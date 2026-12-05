import { Injectable, Logger } from '@nestjs/common';
import { CACHE_PREFIXES, RedisCacheService } from '../cache';
import { PlayerImageResponseDto } from './dto/player-image-response.dto';

interface WikipediaSummaryPayload {
  type?: string;
  thumbnail?: { source?: string };
  originalimage?: { source?: string };
  content_urls?: { desktop?: { page?: string } };
}

interface MediaWikiSearchPayload {
  query?: {
    search?: Array<{ title?: string }>;
  };
}

const WIKIPEDIA_SUMMARY_URL =
  'https://en.wikipedia.org/api/rest_v1/page/summary';
const WIKIPEDIA_SEARCH_URL = 'https://en.wikipedia.org/w/api.php';
const WIKIPEDIA_USER_AGENT =
  'MercatoIQ/1.0 (https://github.com/420-514-MV-Collecte-MercatoIQ/MercatoIQ)';
const REQUEST_TIMEOUT_MS = 3000;
const PORTRAIT_HIT_TTL_SECONDS = 86_400;
const PORTRAIT_MISS_TTL_SECONDS = 3_600;

export function sanitizeHttpsUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function emptyPlayerPortrait(playerId: number): PlayerImageResponseDto {
  return {
    player_id: playerId,
    image_url: null,
    thumbnail_url: null,
    wikipedia_url: null,
  };
}

@Injectable()
export class PlayerPortraitService {
  private readonly logger = new Logger(PlayerPortraitService.name);

  constructor(private readonly cacheService: RedisCacheService) {}

  /**
   * Resolve a player portrait from Wikipedia REST API v1 with MediaWiki search
   * fallback and Redis caching. Never throws on upstream timeouts or misses.
   */
  async getPlayerPortrait(
    playerId: number,
    playerName: string,
  ): Promise<PlayerImageResponseDto> {
    const cacheKey = `${CACHE_PREFIXES.PLAYERS}image:${playerId}`;
    const cached = await this.cacheService.get<PlayerImageResponseDto>(cacheKey);
    if (cached) {
      return cached;
    }

    const cleanName = playerName.trim();
    if (!cleanName) {
      return emptyPlayerPortrait(playerId);
    }

    let result = await this.resolveFromSummaryTitle(playerId, cleanName);

    if (!result.image_url) {
      const matchedTitle = await this.searchFootballerTitle(cleanName);
      if (matchedTitle) {
        result = await this.resolveFromSummaryTitle(playerId, matchedTitle);
      }
    }

    const ttl = result.image_url
      ? PORTRAIT_HIT_TTL_SECONDS
      : PORTRAIT_MISS_TTL_SECONDS;
    await this.cacheService.set(cacheKey, result, ttl);

    return result;
  }

  private async resolveFromSummaryTitle(
    playerId: number,
    title: string,
  ): Promise<PlayerImageResponseDto> {
    const encoded = encodeURIComponent(title.replace(/\s+/g, '_'));
    const summary = await this.fetchJson<WikipediaSummaryPayload>(
      `${WIKIPEDIA_SUMMARY_URL}/${encoded}`,
    );

    if (!summary || summary.type === 'disambiguation') {
      return emptyPlayerPortrait(playerId);
    }

    const thumbnailUrl = sanitizeHttpsUrl(summary.thumbnail?.source);
    const originalUrl = sanitizeHttpsUrl(summary.originalimage?.source);
    const imageUrl = thumbnailUrl ?? originalUrl;

    if (!imageUrl) {
      return emptyPlayerPortrait(playerId);
    }

    return {
      player_id: playerId,
      image_url: imageUrl,
      thumbnail_url: thumbnailUrl ?? imageUrl,
      wikipedia_url: sanitizeHttpsUrl(summary.content_urls?.desktop?.page),
    };
  }

  private async searchFootballerTitle(playerName: string): Promise<string | null> {
    const searchUrl = new URL(WIKIPEDIA_SEARCH_URL);
    searchUrl.searchParams.set('action', 'query');
    searchUrl.searchParams.set('list', 'search');
    searchUrl.searchParams.set('srsearch', `${playerName} footballer`);
    searchUrl.searchParams.set('srlimit', '1');
    searchUrl.searchParams.set('format', 'json');

    const payload = await this.fetchJson<MediaWikiSearchPayload>(
      searchUrl.toString(),
    );
    const title = payload?.query?.search?.[0]?.title?.trim();
    return title || null;
  }

  private async fetchJson<T>(url: string): Promise<T | null> {
    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': WIKIPEDIA_USER_AGENT,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        return null;
      }

      return (await response.json()) as T;
    } catch (err: any) {
      this.logger.warn(
        `Wikipedia lookup failed (${url}): ${err?.message || err}`,
      );
      return null;
    }
  }
}
