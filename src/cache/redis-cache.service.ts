import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { getRedisConfig } from '../config/redis.config';
import { CACHE_PREFIXES, REDIS_CLIENT } from './cache.constants';

export interface CacheStats {
  status: 'connected' | 'disconnected';
  hits: number;
  misses: number;
  hitRatePct: number;
  keyCount: number;
  ttlSeconds: number;
}

@Injectable()
export class RedisCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisCacheService.name);
  private readonly defaultTtlSeconds: number;
  private hits = 0;
  private misses = 0;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly configService: ConfigService,
  ) {
    this.defaultTtlSeconds = getRedisConfig(this.configService).ttlSeconds;
  }

  // Build deterministic cache key from prefix and sorted query parameters
  buildKey(prefix: string, params?: Record<string, any>): string {
    if (!params) {
      return `${prefix}default`;
    }

    const entries = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .sort(([a], [b]) => a.localeCompare(b));

    if (entries.length === 0) {
      return `${prefix}default`;
    }

    const queryPart = entries.map(([k, v]) => `${k}=${v}`).join('&');
    return `${prefix}${queryPart}`;
  }

  // Read JSON payload from Redis and track cache hits/misses
  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(key);
      if (raw !== null) {
        this.hits += 1;
        return JSON.parse(raw) as T;
      }
      this.misses += 1;
      return null;
    } catch (err: any) {
      this.misses += 1;
      this.logger.warn(`Redis GET failed for ${key}: ${err?.message || err}`);
      return null;
    }
  }

  // Write JSON payload to Redis with EX expiration
  async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const ttl = ttlSeconds ?? this.defaultTtlSeconds;
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', ttl);
    } catch (err: any) {
      this.logger.warn(`Redis SET failed for ${key}: ${err?.message || err}`);
    }
  }

  // Read from cache or compute with fetcher and store result
  async getOrSet<T>(
    key: string,
    fetcher: () => Promise<T>,
    ttlSeconds?: number,
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== null) {
      return cached;
    }

    const fresh = await fetcher();
    await this.set(key, fresh, ttlSeconds);
    return fresh;
  }

  // Purge keys matching prefix using non-blocking SCAN + DEL
  async invalidatePattern(prefix: string): Promise<number> {
    let cursor = '0';
    let deleted = 0;

    try {
      do {
        const [nextCursor, keys] = await this.redis.scan(
          cursor,
          'MATCH',
          `${prefix}*`,
          'COUNT',
          100,
        );
        cursor = nextCursor;

        if (keys.length > 0) {
          deleted += await this.redis.del(...keys);
        }
      } while (cursor !== '0');

      return deleted;
    } catch (err: any) {
      this.logger.warn(
        `Redis invalidation failed for ${prefix}*: ${err?.message || err}`,
      );
      return 0;
    }
  }

  // Invalidate domain cache plus dependent Gold analytics cache
  async invalidateDomainCaches(
    domain: 'players' | 'transfers' | 'all',
  ): Promise<number> {
    if (domain === 'all') {
      return this.invalidatePattern(CACHE_PREFIXES.ALL);
    }

    const prefix =
      domain === 'players' ? CACHE_PREFIXES.PLAYERS : CACHE_PREFIXES.TRANSFERS;

    const domainDeleted = await this.invalidatePattern(prefix);
    const analyticsDeleted = await this.invalidatePattern(
      CACHE_PREFIXES.ANALYTICS,
    );
    return domainDeleted + analyticsDeleted;
  }

  // Return cache hit/miss stats and key count for admin metrics
  async getCacheStats(): Promise<CacheStats> {
    let keyCount = 0;
    let status: 'connected' | 'disconnected' = 'connected';

    try {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await this.redis.scan(
          cursor,
          'MATCH',
          `${CACHE_PREFIXES.ALL}*`,
          'COUNT',
          100,
        );
        cursor = nextCursor;
        keyCount += keys.length;
      } while (cursor !== '0');
    } catch (err: any) {
      status = 'disconnected';
      this.logger.warn(`Redis stats failed: ${err?.message || err}`);
    }

    const total = this.hits + this.misses;
    const hitRatePct =
      total > 0 ? Number(((this.hits / total) * 100).toFixed(2)) : 0;

    return {
      status,
      hits: this.hits,
      misses: this.misses,
      hitRatePct,
      keyCount,
      ttlSeconds: this.defaultTtlSeconds,
    };
  }

  async onModuleDestroy(): Promise<void> {
    this.redis.disconnect();
  }
}
