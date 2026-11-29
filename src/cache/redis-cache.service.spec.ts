import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { CACHE_PREFIXES, REDIS_CLIENT } from './cache.constants';
import { RedisCacheService } from './redis-cache.service';

describe('RedisCacheService', () => {
  let service: RedisCacheService;

  const mockRedis = {
    get: jest.fn(),
    set: jest.fn(),
    scan: jest.fn(),
    del: jest.fn(),
    disconnect: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'REDIS_TTL_SECONDS') return '300';
      if (key === 'REDIS_HOST') return 'localhost';
      if (key === 'REDIS_PORT') return '6379';
      return undefined;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RedisCacheService,
        { provide: REDIS_CLIENT, useValue: mockRedis },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<RedisCacheService>(RedisCacheService);
  });

  it('should build deterministic sorted cache keys and skip empty values', () => {
    expect(service.buildKey(CACHE_PREFIXES.PLAYERS)).toBe(
      'mercatoiq:players:default',
    );
    expect(
      service.buildKey(CACHE_PREFIXES.PLAYERS, {
        season: 2024,
        name: '',
        club_id: undefined,
        competition_id: 'ES1',
        page: 1,
      }),
    ).toBe('mercatoiq:players:competition_id=ES1&page=1&season=2024');
  });

  it('should track cache hit and miss on get()', async () => {
    mockRedis.get.mockResolvedValueOnce(JSON.stringify({ ok: true }));
    mockRedis.get.mockResolvedValueOnce(null);

    const hit = await service.get<{ ok: boolean }>('k1');
    const miss = await service.get('k2');

    expect(hit).toEqual({ ok: true });
    expect(miss).toBeNull();

    mockRedis.scan.mockResolvedValueOnce(['0', ['k1']]);
    const stats = await service.getCacheStats();
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(1);
    expect(stats.hitRatePct).toBe(50);
    expect(stats.keyCount).toBe(1);
    expect(stats.status).toBe('connected');
  });

  it('should store value with default or custom TTL in set()', async () => {
    mockRedis.set.mockResolvedValue('OK');

    await service.set('k1', { a: 1 });
    expect(mockRedis.set).toHaveBeenCalledWith(
      'k1',
      JSON.stringify({ a: 1 }),
      'EX',
      300,
    );

    await service.set('k2', { b: 2 }, 60);
    expect(mockRedis.set).toHaveBeenCalledWith(
      'k2',
      JSON.stringify({ b: 2 }),
      'EX',
      60,
    );
  });

  it('should skip fetcher on cache hit and invoke fetcher on miss in getOrSet()', async () => {
    const fetcher = jest.fn().mockResolvedValue({ fresh: true });

    mockRedis.get.mockResolvedValueOnce(JSON.stringify({ fresh: false }));
    const fromCache = await service.getOrSet('k1', fetcher);
    expect(fromCache).toEqual({ fresh: false });
    expect(fetcher).not.toHaveBeenCalled();

    mockRedis.get.mockResolvedValueOnce(null);
    mockRedis.set.mockResolvedValueOnce('OK');
    const fromDb = await service.getOrSet('k1', fetcher);
    expect(fromDb).toEqual({ fresh: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(mockRedis.set).toHaveBeenCalledWith(
      'k1',
      JSON.stringify({ fresh: true }),
      'EX',
      300,
    );
  });

  it('should paginate SCAN and delete matched keys in invalidatePattern()', async () => {
    mockRedis.scan
      .mockResolvedValueOnce(['12', ['mercatoiq:players:p1']])
      .mockResolvedValueOnce(['0', ['mercatoiq:players:p2', 'mercatoiq:players:p3']]);
    mockRedis.del.mockResolvedValueOnce(1).mockResolvedValueOnce(2);

    const deleted = await service.invalidatePattern(CACHE_PREFIXES.PLAYERS);

    expect(deleted).toBe(3);
    expect(mockRedis.scan).toHaveBeenCalledTimes(2);
    expect(mockRedis.del).toHaveBeenNthCalledWith(1, 'mercatoiq:players:p1');
    expect(mockRedis.del).toHaveBeenNthCalledWith(
      2,
      'mercatoiq:players:p2',
      'mercatoiq:players:p3',
    );
  });

  it('should invalidate domain and analytics prefixes in invalidateDomainCaches()', async () => {
    mockRedis.scan
      .mockResolvedValueOnce(['0', ['mercatoiq:players:1']])
      .mockResolvedValueOnce(['0', ['mercatoiq:analytics:kpis:default']]);
    mockRedis.del.mockResolvedValue(1);

    const totalPlayers = await service.invalidateDomainCaches('players');
    expect(totalPlayers).toBe(2);

    mockRedis.scan.mockResolvedValueOnce(['0', ['mercatoiq:transfers:1']]);
    mockRedis.scan.mockResolvedValueOnce(['0', []]);
    const totalTransfers = await service.invalidateDomainCaches('transfers');
    expect(totalTransfers).toBe(1);

    mockRedis.scan.mockResolvedValueOnce(['0', ['mercatoiq:all:1']]);
    const totalAll = await service.invalidateDomainCaches('all');
    expect(totalAll).toBe(1);
  });

  it('should degrade gracefully when Redis throws errors', async () => {
    mockRedis.get.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    mockRedis.set.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    mockRedis.scan.mockRejectedValue(new Error('ECONNREFUSED'));

    expect(await service.get('k1')).toBeNull();
    await expect(service.set('k1', { x: 1 })).resolves.toBeUndefined();
    expect(await service.invalidatePattern(CACHE_PREFIXES.ALL)).toBe(0);

    const stats = await service.getCacheStats();
    expect(stats.status).toBe('disconnected');
    expect(stats.keyCount).toBe(0);
    expect(stats.misses).toBe(1);
  });
});
