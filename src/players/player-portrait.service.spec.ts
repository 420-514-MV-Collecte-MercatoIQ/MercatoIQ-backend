import { Test, TestingModule } from '@nestjs/testing';
import { CACHE_PREFIXES, RedisCacheService } from '../cache';
import {
  PlayerPortraitService,
  sanitizeHttpsUrl,
} from './player-portrait.service';

describe('PlayerPortraitService', () => {
  let service: PlayerPortraitService;
  const originalFetch = global.fetch;

  const mockCacheService = {
    get: jest.fn(),
    set: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockCacheService.get.mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlayerPortraitService,
        { provide: RedisCacheService, useValue: mockCacheService },
      ],
    }).compile();

    service = module.get<PlayerPortraitService>(PlayerPortraitService);
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('sanitizes URLs to allow only HTTPS origins', () => {
    expect(sanitizeHttpsUrl('https://upload.wikimedia.org/a.jpg')).toBe(
      'https://upload.wikimedia.org/a.jpg',
    );
    expect(sanitizeHttpsUrl('http://insecure.example.com/a.jpg')).toBeNull();
    expect(sanitizeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpsUrl(null)).toBeNull();
  });

  it('returns cached portrait immediately on Redis cache hit', async () => {
    const cached = {
      player_id: 342229,
      image_url: 'https://upload.wikimedia.org/mbappe.jpg',
      thumbnail_url: 'https://upload.wikimedia.org/mbappe-thumb.jpg',
      wikipedia_url: 'https://en.wikipedia.org/wiki/Kylian_Mbapp%C3%A9',
    };
    mockCacheService.get.mockResolvedValueOnce(cached);
    global.fetch = jest.fn() as any;

    const result = await service.getPlayerPortrait(342229, 'Kylian Mbappé');
    expect(result).toEqual(cached);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('resolves portrait directly from Wikipedia REST API summary and caches it', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        type: 'standard',
        thumbnail: {
          source: 'https://upload.wikimedia.org/thumb/mbappe.jpg',
        },
        originalimage: {
          source: 'https://upload.wikimedia.org/mbappe.jpg',
        },
        content_urls: {
          desktop: {
            page: 'https://en.wikipedia.org/wiki/Kylian_Mbapp%C3%A9',
          },
        },
      }),
    }) as any;

    const result = await service.getPlayerPortrait(342229, 'Kylian Mbappé');
    expect(result).toEqual({
      player_id: 342229,
      image_url: 'https://upload.wikimedia.org/thumb/mbappe.jpg',
      thumbnail_url: 'https://upload.wikimedia.org/thumb/mbappe.jpg',
      wikipedia_url: 'https://en.wikipedia.org/wiki/Kylian_Mbapp%C3%A9',
    });
    expect(mockCacheService.set).toHaveBeenCalledWith(
      `${CACHE_PREFIXES.PLAYERS}image:342229`,
      result,
      86_400,
    );
  });

  it('falls back to MediaWiki footballer search on 404 or disambiguation', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          query: { search: [{ title: 'Rodri (footballer, born 1996)' }] },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          type: 'standard',
          thumbnail: { source: 'https://upload.wikimedia.org/rodri.jpg' },
          content_urls: {
            desktop: { page: 'https://en.wikipedia.org/wiki/Rodri_(footballer,_born_1996)' },
          },
        }),
      });
    global.fetch = fetchMock as any;

    const result = await service.getPlayerPortrait(357565, 'Rodri');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.image_url).toBe('https://upload.wikimedia.org/rodri.jpg');
  });

  it('returns non-blocking null portrait on timeout or network error', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ETIMEDOUT')) as any;

    const result = await service.getPlayerPortrait(999, 'Unknown Player');
    expect(result).toEqual({
      player_id: 999,
      image_url: null,
      thumbnail_url: null,
      wikipedia_url: null,
    });
    expect(mockCacheService.set).toHaveBeenCalledWith(
      `${CACHE_PREFIXES.PLAYERS}image:999`,
      result,
      3_600,
    );
  });
});
