/**
 * Lightweight in-memory Redis & Mongoose Model test doubles for Supertest E2E
 * integration tests so CRUD, Gold analytics, and Redis caching work without
 * requiring external MongoDB or Redis daemons.
 */

export class InMemoryRedisClient {
  public readonly status = 'ready';
  private readonly store = new Map<string, string>();

  public getCalls = 0;
  public setCalls = 0;
  public scanCalls = 0;
  public delCalls = 0;

  async get(key: string): Promise<string | null> {
    this.getCalls += 1;
    return this.store.get(key) ?? null;
  }

  async set(key: string, value: string, ..._args: unknown[]): Promise<'OK'> {
    this.setCalls += 1;
    this.store.set(key, value);
    return 'OK';
  }

  async scan(_cursor: string, ...args: unknown[]): Promise<[string, string[]]> {
    this.scanCalls += 1;
    const matchIdx = args.findIndex(
      (a) => typeof a === 'string' && a.toUpperCase() === 'MATCH',
    );
    const pattern = matchIdx >= 0 ? String(args[matchIdx + 1] ?? '*') : '*';
    const regex = globToRegex(pattern);
    const matched = Array.from(this.store.keys()).filter((k) => regex.test(k));
    return ['0', matched];
  }

  async del(...keys: string[]): Promise<number> {
    this.delCalls += 1;
    let deleted = 0;
    for (const key of keys) {
      if (this.store.delete(key)) {
        deleted += 1;
      }
    }
    return deleted;
  }

  async quit(): Promise<'OK'> {
    return 'OK';
  }

  disconnect(): void {
    // No-op teardown hook for RedisCacheService.onModuleDestroy()
  }

  storedKeys(): string[] {
    return Array.from(this.store.keys());
  }

  resetAll(): void {
    this.store.clear();
    this.getCalls = 0;
    this.setCalls = 0;
    this.scanCalls = 0;
    this.delCalls = 0;
  }
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function getNestedValue(doc: Record<string, any>, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, part) => {
    if (acc === null || acc === undefined || typeof acc !== 'object') {
      return undefined;
    }
    return (acc as Record<string, unknown>)[part];
  }, doc);
}

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (
    condition !== null &&
    typeof condition === 'object' &&
    !Array.isArray(condition) &&
    !(condition instanceof Date)
  ) {
    const ops = condition as Record<string, any>;
    if ('$regex' in ops) {
      const regex = new RegExp(String(ops.$regex), String(ops.$options ?? ''));
      return typeof value === 'string' && regex.test(value);
    }
    if ('$ne' in ops) {
      return value !== ops.$ne;
    }
    if ('$in' in ops && Array.isArray(ops.$in)) {
      return ops.$in.includes(value);
    }
  }
  return value === condition;
}

function matchesFilter(
  doc: Record<string, any>,
  filter: Record<string, any> = {},
): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$or' && Array.isArray(cond)) {
      const anyMatch = cond.some((sub) =>
        matchesFilter(doc, sub as Record<string, any>),
      );
      if (!anyMatch) return false;
      continue;
    }
    const actual = getNestedValue(doc, key);
    if (!matchesCondition(actual, cond)) {
      return false;
    }
  }
  return true;
}

function compareDocs(
  a: Record<string, any>,
  b: Record<string, any>,
  sortSpec: Record<string, 1 | -1>,
): number {
  for (const [field, dir] of Object.entries(sortSpec)) {
    const va = getNestedValue(a, field);
    const vb = getNestedValue(b, field);
    const na = va instanceof Date ? va.getTime() : (va ?? -Infinity);
    const nb = vb instanceof Date ? vb.getTime() : (vb ?? -Infinity);
    if (na === nb) continue;
    return (na > nb ? 1 : -1) * dir;
  }
  return 0;
}

function applySelect<T extends Record<string, any>>(
  doc: T,
  selectSpec: string | null,
): T {
  if (!selectSpec) return { ...doc };
  const fields = selectSpec.trim().split(/\s+/).filter(Boolean);
  if (fields.length === 0) return { ...doc };
  if (fields.every((f) => !f.startsWith('-'))) {
    const picked: Record<string, any> = {};
    if ('_id' in doc) picked._id = doc._id;
    for (const f of fields) {
      if (f in doc) picked[f] = doc[f];
    }
    return picked as T;
  }
  const cloned = { ...doc };
  for (const f of fields) {
    if (f.startsWith('-')) {
      delete cloned[f.slice(1)];
    }
  }
  return cloned;
}

let objectIdSeq = 1;
function nextObjectId(): string {
  const hex = (objectIdSeq++).toString(16).padStart(24, '0');
  return hex.slice(-24);
}

export interface InMemoryModel<T extends Record<string, any>> {
  new (doc: Partial<T>): { save: () => Promise<T> };
  readCount: number;
  resetReadCount: () => void;
  setDocs: (next: T[]) => void;
  getDocs: () => T[];
  find: (filter?: Record<string, any>) => any;
  findOne: (filter?: Record<string, any>) => any;
  findById: (id: string) => any;
  findOneAndUpdate: (
    filter: Record<string, any>,
    update: Record<string, any>,
    opts?: { new?: boolean },
  ) => { exec: () => Promise<T | null> };
  findByIdAndUpdate: (
    id: string,
    update: Record<string, any>,
    opts?: { new?: boolean },
  ) => { exec: () => Promise<T | null> };
  findOneAndDelete: (filter: Record<string, any>) => {
    exec: () => Promise<T | null>;
  };
  findByIdAndDelete: (id: string) => { exec: () => Promise<T | null> };
  countDocuments: (filter?: Record<string, any>) => {
    exec: () => Promise<number>;
  };
}

export function createInMemoryModel<T extends Record<string, any>>(
  initialDocs: T[] = [],
  options: { uniqueKey?: keyof T } = {},
): InMemoryModel<T> {
  let docs: T[] = initialDocs.map((d) => ({
    _id: d._id ?? nextObjectId(),
    ...d,
  }));

  function InMemoryDoc(this: any, payload: Partial<T>) {
    this.save = async (): Promise<T> => {
      if (options.uniqueKey) {
        const keyName = String(options.uniqueKey);
        const dup = docs.find((d) => d[keyName] === (payload as any)[keyName]);
        if (dup) {
          const err: any = new Error('Duplicate key error');
          err.code = 11000;
          throw err;
        }
      }
      const saved = {
        _id: nextObjectId(),
        ...payload,
      } as unknown as T;
      docs.push(saved);
      return { ...saved };
    };
  }

  const model = InMemoryDoc as unknown as InMemoryModel<T>;
  model.readCount = 0;
  model.resetReadCount = () => {
    model.readCount = 0;
  };
  model.setDocs = (next: T[]) => {
    docs = next.map((d) => ({ _id: d._id ?? nextObjectId(), ...d }));
  };
  model.getDocs = () => docs.map((d) => ({ ...d }));

  model.find = (filter: Record<string, any> = {}) => {
    let sortSpec: Record<string, 1 | -1> | null = null;
    let skipCount = 0;
    let limitCount: number | null = null;
    let selectSpec: string | null = null;

    const chain = {
      sort(s: Record<string, 1 | -1>) {
        sortSpec = s;
        return chain;
      },
      skip(n: number) {
        skipCount = n;
        return chain;
      },
      limit(n: number) {
        limitCount = n;
        return chain;
      },
      select(s: string) {
        selectSpec = s;
        return chain;
      },
      lean() {
        return chain;
      },
      async exec(): Promise<T[]> {
        model.readCount += 1;
        let result = docs.filter((d) => matchesFilter(d, filter));
        if (sortSpec) {
          result = [...result].sort((a, b) => compareDocs(a, b, sortSpec!));
        }
        if (skipCount > 0) {
          result = result.slice(skipCount);
        }
        if (limitCount !== null) {
          result = result.slice(0, limitCount);
        }
        return result.map((d) => applySelect(d, selectSpec));
      },
    };
    return chain;
  };

  model.findOne = (filter: Record<string, any> = {}) => {
    let sortSpec: Record<string, 1 | -1> | null = null;
    let selectSpec: string | null = null;

    const chain = {
      sort(s: Record<string, 1 | -1>) {
        sortSpec = s;
        return chain;
      },
      select(s: string) {
        selectSpec = s;
        return chain;
      },
      lean() {
        return chain;
      },
      async exec(): Promise<T | null> {
        model.readCount += 1;
        let result = docs.filter((d) => matchesFilter(d, filter));
        if (sortSpec) {
          result = [...result].sort((a, b) => compareDocs(a, b, sortSpec!));
        }
        if (result.length === 0) return null;
        return applySelect(result[0], selectSpec);
      },
    };
    return chain;
  };

  model.findById = (id: string) => model.findOne({ _id: id });

  model.findOneAndUpdate = (
    filter: Record<string, any>,
    update: Record<string, any>,
    opts?: { new?: boolean },
  ) => ({
    async exec(): Promise<T | null> {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return null;
      const prev = { ...docs[idx] };
      const next = { ...docs[idx], ...update } as T;
      docs[idx] = next;
      return opts?.new ? { ...next } : prev;
    },
  });

  model.findByIdAndUpdate = (
    id: string,
    update: Record<string, any>,
    opts?: { new?: boolean },
  ) => model.findOneAndUpdate({ _id: id }, update, opts);

  model.findOneAndDelete = (filter: Record<string, any>) => ({
    async exec(): Promise<T | null> {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return null;
      const [removed] = docs.splice(idx, 1);
      return { ...removed };
    },
  });

  model.findByIdAndDelete = (id: string) => model.findOneAndDelete({ _id: id });

  model.countDocuments = (filter: Record<string, any> = {}) => ({
    async exec(): Promise<number> {
      model.readCount += 1;
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },
  });

  return model;
}
