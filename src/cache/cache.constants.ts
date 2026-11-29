export const REDIS_CLIENT = 'REDIS_CLIENT';

export const CACHE_PREFIXES = {
  ALL: 'mercatoiq:',
  ANALYTICS: 'mercatoiq:analytics:',
  PLAYERS: 'mercatoiq:players:',
  TRANSFERS: 'mercatoiq:transfers:',
} as const;
