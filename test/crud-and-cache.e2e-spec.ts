import * as request from 'supertest';
import { createE2eApp, E2eContext } from './helpers/create-e2e-app';

describe('Silver CRUD & Redis Cache (e2e)', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  beforeEach(() => {
    ctx.resetAll();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('Players CRUD', () => {
    it('GET /api/v1/players?page=1&limit=20 paginates, sorts by market value, and filters', async () => {
      const server = ctx.app.getHttpServer();

      const listRes = await request(server)
        .get('/api/v1/players?page=1&limit=20')
        .expect(200);

      expect(listRes.body.data).toHaveLength(3);
      expect(listRes.body.data[0].player_id).toBe(581678); // Highest value (180M)
      expect(listRes.body.meta).toEqual({
        total: 3,
        page: 1,
        limit: 20,
        totalPages: 1,
      });

      const filtered = await request(server)
        .get('/api/v1/players?name=Mbapp&club_id=418&position=Attack')
        .expect(200);

      expect(filtered.body.data).toHaveLength(1);
      expect(filtered.body.data[0].player_name).toBe('Kylian Mbappé');
    });

    it('GET /api/v1/players/:id returns a player or 404 when missing', async () => {
      const server = ctx.app.getHttpServer();

      const okRes = await request(server).get('/api/v1/players/342229').expect(200);
      expect(okRes.body.player_name).toBe('Kylian Mbappé');

      const missingRes = await request(server).get('/api/v1/players/999999').expect(404);
      expect(missingRes.body.statusCode).toBe(404);
    });

    it('POST / PATCH / DELETE /api/v1/players enforces DTO validation, 409 duplicate, and 404 checks', async () => {
      const server = ctx.app.getHttpServer();

      // Rejects unknown fields (forbidNonWhitelisted) and invalid types -> 400
      await request(server)
        .post('/api/v1/players')
        .send({ player_id: -5, player_name: '', unexpectedField: true })
        .expect(400);

      // Creates new player -> 201
      const createRes = await request(server)
        .post('/api/v1/players')
        .send({
          player_id: 937958,
          player_name: 'Pau Cubarsí',
          position: 'Defender',
          nationality: 'Spain',
          current_club: { club_id: 131, club_name: 'FC Barcelona' },
          current_market_value_eur: 70_000_000,
        })
        .expect(201);

      expect(createRes.body.player_id).toBe(937958);
      expect(ctx.pipelineMock.triggerCrudGoldRefresh).toHaveBeenCalledTimes(1);

      // Duplicate player_id -> 409 Conflict
      await request(server)
        .post('/api/v1/players')
        .send({ player_id: 937958, player_name: 'Duplicate' })
        .expect(409);

      // Update -> 200
      const patchRes = await request(server)
        .patch('/api/v1/players/937958')
        .send({ current_market_value_eur: 85_000_000 })
        .expect(200);
      expect(patchRes.body.current_market_value_eur).toBe(85_000_000);

      // Missing update -> 404
      await request(server)
        .patch('/api/v1/players/888888')
        .send({ position: 'Attack' })
        .expect(404);

      // Delete -> 200 and subsequent GET -> 404
      const delRes = await request(server).delete('/api/v1/players/937958').expect(200);
      expect(delRes.body).toEqual({ deleted: true, player_id: 937958 });
      await request(server).get('/api/v1/players/937958').expect(404);
    });
  });

  describe('Transfers CRUD', () => {
    it('GET /api/v1/transfers supports pagination and filters ($or club_id)', async () => {
      const server = ctx.app.getHttpServer();

      const res = await request(server)
        .get('/api/v1/transfers?page=1&limit=20&season=2024&competition_id=FR1&club_id=294')
        .expect(200);

      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].to_club_name).toBe('Paris Saint-Germain');
      expect(res.body.meta.total).toBe(1);
    });

    it('POST / GET / PATCH / DELETE /api/v1/transfers full lifecycle + 404 checks', async () => {
      const server = ctx.app.getHttpServer();

      // Unknown / invalid _id -> 404
      await request(server).get('/api/v1/transfers/not-an-object-id').expect(404);
      await request(server)
        .get('/api/v1/transfers/67461d90f8c1e2a4b9099999')
        .expect(404);

      const created = await request(server)
        .post('/api/v1/transfers')
        .send({
          player_id: 342229,
          season: 2024,
          competition_id: 'ES1',
          position: 'Attack',
          from_club_id: 583,
          from_club_name: 'Paris Saint-Germain',
          to_club_id: 418,
          to_club_name: 'Real Madrid',
          transfer_date: '2024-07-01',
          transfer_fee_eur: 0,
          market_value_at_transfer_eur: 180_000_000,
          transfer_type: 'free',
        })
        .expect(201);

      const createdId = created.body._id;
      expect(createdId).toBeDefined();

      const fetched = await request(server)
        .get(`/api/v1/transfers/${createdId}`)
        .expect(200);
      expect(fetched.body.to_club_name).toBe('Real Madrid');

      const updated = await request(server)
        .patch(`/api/v1/transfers/${createdId}`)
        .send({ transfer_fee_eur: 15_000_000 })
        .expect(200);
      expect(updated.body.transfer_fee_eur).toBe(15_000_000);

      const deleted = await request(server)
        .delete(`/api/v1/transfers/${createdId}`)
        .expect(200);
      expect(deleted.body).toEqual({ deleted: true, id: createdId });

      await request(server).get(`/api/v1/transfers/${createdId}`).expect(404);
    });
  });

  describe('Redis Cache Hit & SCAN/DEL Invalidation E2E', () => {
    it('serves repeated GET requests from Redis cache and invalidates via SCAN/DEL after mutations', async () => {
      const server = ctx.app.getHttpServer();

      // 1st GET -> cache miss -> hits in-memory Mongo model (find + countDocuments = 2 reads)
      await request(server).get('/api/v1/players?page=1&limit=20').expect(200);
      expect(ctx.models.player.readCount).toBe(2);
      expect(ctx.redis.setCalls).toBe(1);
      expect(ctx.redis.storedKeys()).toContain('mercatoiq:players:limit=20&page=1');

      // 2nd GET -> cache hit -> zero additional Mongo reads
      await request(server).get('/api/v1/players?page=1&limit=20').expect(200);
      expect(ctx.models.player.readCount).toBe(2);

      // Warm an analytics key as well to verify cross-domain invalidation on mutation
      await request(server).get('/api/v1/analytics/club-roi?page=1&limit=20').expect(200);
      expect(
        ctx.redis.storedKeys().some((k) => k.startsWith('mercatoiq:analytics:')),
      ).toBe(true);

      // POST mutation triggers SCAN + DEL across mercatoiq:players:* AND mercatoiq:analytics:*
      await request(server)
        .post('/api/v1/players')
        .send({
          player_id: 743595,
          player_name: 'Désiré Doué',
          position: 'Attack',
          current_market_value_eur: 60_000_000,
        })
        .expect(201);

      expect(ctx.redis.scanCalls).toBeGreaterThanOrEqual(2);
      expect(ctx.redis.delCalls).toBeGreaterThanOrEqual(2);
      expect(ctx.redis.storedKeys()).toEqual([]);

      // Next GET misses cleared cache and reads the new 4th player from Mongo
      const afterPost = await request(server)
        .get('/api/v1/players?page=1&limit=20')
        .expect(200);
      expect(afterPost.body.meta.total).toBe(4);
      expect(ctx.models.player.readCount).toBe(4);

      // PATCH and DELETE also purge player caches cleanly
      await request(server)
        .patch('/api/v1/players/743595')
        .send({ current_market_value_eur: 72_000_000 })
        .expect(200);
      expect(ctx.redis.storedKeys()).toEqual([]);

      await request(server).delete('/api/v1/players/743595').expect(200);
      const afterDelete = await request(server)
        .get('/api/v1/players?page=1&limit=20')
        .expect(200);
      expect(afterDelete.body.meta.total).toBe(3);

      const stats = await ctx.cacheService.getCacheStats();
      expect(stats.status).toBe('connected');
      expect(stats.hits).toBeGreaterThanOrEqual(1);
    });
  });
});
