import { ConfigService } from '@nestjs/config';

export interface RedisConfig {
  url?: string;
  host: string;
  port: number;
  ttlSeconds: number;
}

export const getRedisConfig = (configService: ConfigService): RedisConfig => ({
  url: configService.get<string>('REDIS_URL') || undefined,
  host: configService.get<string>('REDIS_HOST') || 'localhost',
  port: Number(configService.get<string>('REDIS_PORT')) || 6379,
  ttlSeconds: Number(configService.get<string>('REDIS_TTL_SECONDS')) || 300,
});
