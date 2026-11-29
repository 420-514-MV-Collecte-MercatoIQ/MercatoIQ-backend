import { CacheModule } from '@nestjs/cache-manager';
import { Global, Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import Redis, { RedisOptions } from 'ioredis';
import { getRedisConfig } from '../config/redis.config';
import { REDIS_CLIENT } from './cache.constants';
import { RedisCacheService } from './redis-cache.service';

@Global()
@Module({
  imports: [
    CacheModule.registerAsync({
      isGlobal: true,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        ttl: getRedisConfig(configService).ttlSeconds * 1000,
      }),
    }),
  ],
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const logger = new Logger('RedisCacheModule');
        const config = getRedisConfig(configService);
        const options: RedisOptions = {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          retryStrategy: (times) =>
            times > 3 ? null : Math.min(times * 200, 1000),
        };

        const client = config.url
          ? new Redis(config.url, options)
          : new Redis({ host: config.host, port: config.port, ...options });

        // Prevent unhandled error events from crashing the server when Redis is down
        client.on('error', (err) => {
          logger.warn(`Redis unavailable: ${err.message}`);
        });

        return client;
      },
    },
    RedisCacheService,
  ],
  exports: [REDIS_CLIENT, RedisCacheService, CacheModule],
})
export class RedisCacheModule {}
