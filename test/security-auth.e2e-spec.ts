import { ConflictException, INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import * as request from 'supertest';
import { AdminController } from '../src/admin/admin.controller';
import { AdminService } from '../src/admin/admin.service';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import { configureApp } from '../src/app.setup';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { RolesGuard } from '../src/auth/guards/roles.guard';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { REDIS_CLIENT, RedisCacheService } from '../src/cache';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import {
  AUTH_THROTTLE_LIMIT,
  getThrottlerConfig,
} from '../src/config/security.config';
import { SilverPlayer, SilverTransfer } from '../src/database/schemas/silver';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { PipelineLog } from '../src/pipeline/schemas/pipeline-log.schema';
import { PlayersController } from '../src/players/players.controller';
import { PlayersService } from '../src/players/players.service';
import { TransfersController } from '../src/transfers/transfers.controller';
import { TransfersService } from '../src/transfers/transfers.service';
import { User } from '../src/users/schemas/user.schema';
import { UsersService } from '../src/users/users.service';
import { buildSeedData } from './helpers/create-e2e-app';
import {
  createInMemoryModel,
  InMemoryModel,
  InMemoryRedisClient,
} from './helpers/in-memory-stores';

const TEST_JWT_SECRET = 'mercatoiq-test-jwt-secret-2026';

interface SecurityE2eContext {
  app: INestApplication;
  jwtService: JwtService;
  userModel: InMemoryModel<Record<string, any>>;
  playerModel: InMemoryModel<Record<string, any>>;
  transferModel: InMemoryModel<Record<string, any>>;
  pipelineMock: {
    startRunAsync: jest.Mock;
    triggerCrudGoldRefresh: jest.Mock;
    getRecentLogs: jest.Mock;
    getStatus: jest.Mock;
  };
  redis: InMemoryRedisClient;
}

async function createSecurityE2eApp(
  throttleOverrides: { ttl?: string; limit?: string } = {},
): Promise<SecurityE2eContext> {
  const seeds = buildSeedData();
  const redis = new InMemoryRedisClient();
  const userModel = createInMemoryModel<Record<string, any>>([], {
    uniqueKey: 'email',
  });
  const playerModel = createInMemoryModel<Record<string, any>>(seeds.players, {
    uniqueKey: 'player_id',
  });
  const transferModel = createInMemoryModel<Record<string, any>>(
    seeds.transfers,
  );

  const pipelineMock = {
    startRunAsync: jest.fn((trigger: string, layer: string) => ({
      status: 'accepted' as const,
      trigger,
      layer,
      startedAt: new Date('2026-12-05T16:00:00.000Z'),
      message: `Pipeline run started in background (trigger=${trigger}, layer=${layer})`,
    })),
    triggerCrudGoldRefresh: jest.fn(),
    getRecentLogs: jest.fn().mockResolvedValue([]),
    getStatus: jest.fn().mockReturnValue({ isRunning: false, activeRun: null }),
  };

  const pipelineLogModelMock = {
    findOne: jest.fn().mockReturnValue({
      sort: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({ duration_ms: 4200 }),
    }),
    aggregate: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue([
        { _id: { trigger_type: 'manual', status: 'success' }, count: 2 },
      ]),
    }),
  };

  const mockConnection = {
    db: {
      collection: jest.fn(() => ({
        countDocuments: jest.fn().mockResolvedValue(10),
      })),
    },
  };

  const envValues: Record<string, string> = {
    NODE_ENV: 'test',
    API_PREFIX: 'api/v1',
    CORS_ORIGIN: 'http://localhost:5173',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    BCRYPT_SALT_ROUNDS: '4',
    THROTTLE_TTL: throttleOverrides.ttl ?? '60000',
    THROTTLE_LIMIT: throttleOverrides.limit ?? '100',
  };

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => envValues],
      }),
      PassportModule,
      JwtModule.register({
        secret: TEST_JWT_SECRET,
        signOptions: { expiresIn: '1h' },
      }),
      ThrottlerModule.forRootAsync({
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: getThrottlerConfig,
      }),
    ],
    controllers: [
      AppController,
      AuthController,
      PlayersController,
      TransfersController,
      AdminController,
    ],
    providers: [
      AppService,
      UsersService,
      AuthService,
      JwtStrategy,
      PlayersService,
      TransfersService,
      AdminService,
      RedisCacheService,
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
      { provide: REDIS_CLIENT, useValue: redis },
      { provide: PipelineService, useValue: pipelineMock },
      { provide: getConnectionToken(), useValue: mockConnection },
      { provide: getModelToken(User.name), useValue: userModel },
      { provide: getModelToken(SilverPlayer.name), useValue: playerModel },
      { provide: getModelToken(SilverTransfer.name), useValue: transferModel },
      {
        provide: getModelToken(PipelineLog.name),
        useValue: pipelineLogModelMock,
      },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const jwtService = moduleRef.get(JwtService);

  return {
    app,
    jwtService,
    userModel,
    playerModel,
    transferModel,
    pipelineMock,
    redis,
  };
}

describe('Backend Security: JWT Auth, RBAC, Validation & Throttler (e2e)', () => {
  let ctx: SecurityE2eContext;
  let userToken: string;
  let adminToken: string;

  beforeAll(async () => {
    ctx = await createSecurityE2eApp({ limit: '100' });

    // Seed an admin account directly in the user store
    const adminPasswordHash = await bcrypt.hash('AdminSecret2026!', 4);
    ctx.userModel.setDocs([
      {
        _id: '67461d90f8c1e2a4b9999999',
        email: 'admin@mercatoiq.io',
        password_hash: adminPasswordHash,
        role: 'admin',
      },
    ]);

    adminToken = await ctx.jwtService.signAsync({
      sub: '67461d90f8c1e2a4b9999999',
      email: 'admin@mercatoiq.io',
      role: 'admin',
    });

    // Register a regular user via the real HTTP register endpoint
    const registerRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'user@mercatoiq.io',
        password: 'UserSecret2026!',
      })
      .expect(201);

    userToken = registerRes.body.access_token;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('Auth: Register, Login & bcrypt Hashing', () => {
    it('POST /api/v1/auth/register hashes password with bcrypt, assigns role user, and rejects duplicates with 409', async () => {
      const server = ctx.app.getHttpServer();

      const res = await request(server)
        .post('/api/v1/auth/register')
        .send({
          email: 'New.Scout@MercatoIQ.io',
          password: 'StrongPassword2026!',
        })
        .expect(201);

      expect(res.body.access_token).toEqual(expect.any(String));
      expect(res.body.user).toEqual(
        expect.objectContaining({
          email: 'new.scout@mercatoiq.io',
          role: 'user',
        }),
      );

      // Stored password must be a real bcrypt hash, never plaintext
      const storedUser = ctx.userModel
        .getDocs()
        .find((u) => u.email === 'new.scout@mercatoiq.io');
      expect(storedUser).toBeDefined();
      expect(storedUser?.password_hash).not.toBe('StrongPassword2026!');
      expect(storedUser?.password_hash).toMatch(/^\$2[abxy]\$/);
      expect(
        await bcrypt.compare(
          'StrongPassword2026!',
          storedUser?.password_hash as string,
        ),
      ).toBe(true);

      // Duplicate email -> 409 Conflict
      const dupRes = await request(server)
        .post('/api/v1/auth/register')
        .send({
          email: 'new.scout@mercatoiq.io',
          password: 'StrongPassword2026!',
        })
        .expect(409);
      expect(dupRes.body.statusCode).toBe(409);
    });

    it('POST /api/v1/auth/login returns 200 with JWT on valid credentials and 401 on invalid credentials', async () => {
      const server = ctx.app.getHttpServer();

      const okRes = await request(server)
        .post('/api/v1/auth/login')
        .send({
          email: 'admin@mercatoiq.io',
          password: 'AdminSecret2026!',
        })
        .expect(200);

      expect(okRes.body.access_token).toEqual(expect.any(String));
      expect(okRes.body.user.role).toBe('admin');

      // Wrong password -> 401 Unauthorized
      const wrongPass = await request(server)
        .post('/api/v1/auth/login')
        .send({
          email: 'admin@mercatoiq.io',
          password: 'WrongPassword!',
        })
        .expect(401);
      expect(wrongPass.body.statusCode).toBe(401);
      expect(wrongPass.body.message).toBe('Invalid credentials');
      expect(wrongPass.body.stack).toBeUndefined();

      // Unknown email -> same 401 Unauthorized message
      const unknownEmail = await request(server)
        .post('/api/v1/auth/login')
        .send({
          email: 'nobody@mercatoiq.io',
          password: 'WrongPassword!',
        })
        .expect(401);
      expect(unknownEmail.body.statusCode).toBe(401);
      expect(unknownEmail.body.message).toBe('Invalid credentials');
    });
  });

  describe('JWT Guard, Helmet Headers & RBAC Enforcement (401 / 403 / 2xx)', () => {
    it('allows @Public() GET /api/v1/health without JWT and sets Helmet security headers', async () => {
      const res = await request(ctx.app.getHttpServer())
        .get('/api/v1/health')
        .expect(200);

      expect(res.body.status).toBe('ok');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });

    it('returns 401 Unauthorized when JWT is missing or invalid on mutations and admin routes', async () => {
      const server = ctx.app.getHttpServer();

      await request(server)
        .post('/api/v1/players')
        .send({ player_id: 1001, player_name: 'Unauth Player' })
        .expect(401);

      await request(server)
        .patch('/api/v1/players/342229')
        .send({ position: 'Attack' })
        .expect(401);

      await request(server).delete('/api/v1/players/342229').expect(401);

      await request(server)
        .post('/api/v1/transfers')
        .send({ player_id: 342229, season: 2024, competition_id: 'ES1' })
        .expect(401);

      await request(server)
        .post('/api/v1/admin/pipeline/trigger')
        .send({ layer: 'gold' })
        .expect(401);

      await request(server).get('/api/v1/admin/metrics').expect(401);

      // Invalid / forged Bearer token -> 401
      await request(server)
        .get('/api/v1/admin/metrics')
        .set('Authorization', 'Bearer invalid.jwt.token')
        .expect(401);
    });

    it('returns 403 Forbidden when regular user accesses /api/v1/admin/* routes', async () => {
      const server = ctx.app.getHttpServer();

      const triggerRes = await request(server)
        .post('/api/v1/admin/pipeline/trigger')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ layer: 'gold' })
        .expect(403);
      expect(triggerRes.body.statusCode).toBe(403);

      const metricsRes = await request(server)
        .get('/api/v1/admin/metrics')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(403);
      expect(metricsRes.body.statusCode).toBe(403);

      // Same user token IS allowed on non-admin player routes
      await request(server)
        .get('/api/v1/players')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
    });

    it('allows admin role to access /api/v1/admin/pipeline/trigger (202/409) and /api/v1/admin/metrics (200)', async () => {
      const server = ctx.app.getHttpServer();

      const triggerRes = await request(server)
        .post('/api/v1/admin/pipeline/trigger')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ layer: 'gold' })
        .expect(202);
      expect(triggerRes.body.status).toBe('accepted');
      expect(triggerRes.body.layer).toBe('gold');

      // Overlapping run returns 409 Conflict
      ctx.pipelineMock.startRunAsync.mockImplementationOnce(() => {
        throw new ConflictException('A pipeline run is already in progress.');
      });
      const conflictRes = await request(server)
        .post('/api/v1/admin/pipeline/trigger')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ layer: 'all' })
        .expect(409);
      expect(conflictRes.body.statusCode).toBe(409);

      const metricsRes = await request(server)
        .get('/api/v1/admin/metrics')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(metricsRes.body.counts).toEqual({
        bronze: 80,
        silver: 30,
        gold: 40,
      });
      expect(metricsRes.body.redis.connected).toBe(true);
    });
  });

  describe('DTO Validation (400 Bad Request via ValidationPipe)', () => {
    it('rejects invalid payloads and non-whitelisted properties (including role escalation attempts)', async () => {
      const server = ctx.app.getHttpServer();

      // Attempt to inject role: 'admin' on public signup -> rejected by forbidNonWhitelisted
      const escalationRes = await request(server)
        .post('/api/v1/auth/register')
        .send({
          email: 'attacker@mercatoiq.io',
          password: 'StrongPassword2026!',
          role: 'admin',
        })
        .expect(400);
      expect(escalationRes.body.statusCode).toBe(400);
      expect(escalationRes.body.path).toBe('/api/v1/auth/register');

      // Invalid email + short password -> 400
      const badRegister = await request(server)
        .post('/api/v1/auth/register')
        .send({ email: 'not-an-email', password: '123' })
        .expect(400);
      expect(badRegister.body.statusCode).toBe(400);
      expect(Array.isArray(badRegister.body.message)).toBe(true);

      // Invalid layer on admin pipeline trigger -> 400
      await request(server)
        .post('/api/v1/admin/pipeline/trigger')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ layer: 'invalid-layer' })
        .expect(400);

      // Invalid ?limit on admin metrics -> 400
      await request(server)
        .get('/api/v1/admin/metrics?limit=500')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      // Unknown field on player creation -> 400
      await request(server)
        .post('/api/v1/players')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          player_id: 999111,
          player_name: 'Test Player',
          injectedField: true,
        })
        .expect(400);
    });
  });

  describe('Rate Limiting (@nestjs/throttler -> 429 Too Many Requests)', () => {
    let throttledCtx: SecurityE2eContext;
    let throttledUserToken: string;

    beforeAll(async () => {
      throttledCtx = await createSecurityE2eApp({ ttl: '60000', limit: '3' });
      throttledUserToken = await throttledCtx.jwtService.signAsync({
        sub: 'user-throttle-1',
        email: 'throttle@mercatoiq.io',
        role: 'user',
      });
    });

    afterAll(async () => {
      await throttledCtx.app.close();
    });

    it('enforces global rate limit (429) while exempting @SkipThrottle() /health', async () => {
      const server = throttledCtx.app.getHttpServer();

      // First 3 requests within global limit succeed
      for (let i = 0; i < 3; i += 1) {
        await request(server)
          .get('/api/v1/players')
          .set('Authorization', `Bearer ${throttledUserToken}`)
          .expect(200);
      }

      // 4th request exceeds global THROTTLE_LIMIT=3 -> 429 Too Many Requests
      const blocked = await request(server)
        .get('/api/v1/players')
        .set('Authorization', `Bearer ${throttledUserToken}`)
        .expect(429);
      expect(blocked.body.statusCode).toBe(429);
      expect(blocked.body.error).toBe('Too Many Requests');
      expect(blocked.body.path).toBe('/api/v1/players');

      // @SkipThrottle() health endpoint still responds 200
      await request(server).get('/api/v1/health').expect(200);
    });

    it('enforces stricter route-level @Throttle limit on POST /api/v1/auth/login', async () => {
      // Fresh app with higher global limit (50) so auth route override (10) triggers first
      const authLimitCtx = await createSecurityE2eApp({
        ttl: '60000',
        limit: '50',
      });
      try {
        const server = authLimitCtx.app.getHttpServer();

        for (let i = 0; i < AUTH_THROTTLE_LIMIT; i += 1) {
          await request(server)
            .post('/api/v1/auth/login')
            .send({ email: 'nobody@mercatoiq.io', password: 'WrongPassword!' })
            .expect(401);
        }

        const rateLimited = await request(server)
          .post('/api/v1/auth/login')
          .send({ email: 'nobody@mercatoiq.io', password: 'WrongPassword!' })
          .expect(429);

        expect(rateLimited.body.statusCode).toBe(429);
        expect(rateLimited.body.error).toBe('Too Many Requests');
        expect(rateLimited.body.path).toBe('/api/v1/auth/login');
      } finally {
        await authLimitCtx.app.close();
      }
    });
  });
});
