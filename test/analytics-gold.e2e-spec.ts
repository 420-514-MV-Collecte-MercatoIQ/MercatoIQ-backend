import * as request from 'supertest';
import { createE2eApp, E2eContext } from './helpers/create-e2e-app';

describe('Gold Analytics & Cross-Domain Cache Invalidation (e2e)', () => {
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

  it('GET /api/v1/analytics/kpis returns Silver counts, top ROI club, top UCL step-up, and freshness', async () => {
    const server = ctx.app.getHttpServer();

    const res = await request(server).get('/api/v1/analytics/kpis').expect(200);

    expect(res.body.total_appearances_analysed).toBe(2);
    expect(res.body.total_players).toBe(3);
    expect(res.body.total_transfers).toBe(2);
    expect(res.body.top_roi_club.club_name).toBe('Bayer 04 Leverkusen');
    expect(res.body.top_ucl_step_up_player.player_name).toBe('Kylian Mbappé');
    expect(res.body.last_updated).toBe('2026-12-01T12:00:00.000Z');

    // Filtered KPIs by competition_id
    const frKpis = await request(server)
      .get('/api/v1/analytics/kpis?competition_id=FR1&season=2024')
      .expect(200);
    expect(frKpis.body.total_appearances_analysed).toBe(1);
    expect(frKpis.body.total_transfers).toBe(1);
  });

  it('serves all 4 Gold analytical endpoints (Q1-Q4) with filtering and pagination', async () => {
    const server = ctx.app.getHttpServer();

    // Q1: Club Transfer ROI
    const q1 = await request(server)
      .get('/api/v1/analytics/club-roi?page=1&limit=20&competition_id=GB1')
      .expect(200);
    expect(q1.body.data).toHaveLength(1);
    expect(q1.body.data[0].club_name).toBe('Arsenal FC');
    expect(q1.body.meta).toEqual({ total: 1, page: 1, limit: 20, totalPages: 1 });

    // Q2: U23 Scouting (ML Fair Value)
    const q2 = await request(server)
      .get('/api/v1/analytics/scouting-u23?page=1&limit=20&position=Attack')
      .expect(200);
    expect(q2.body.data).toHaveLength(1);
    expect(q2.body.data[0].player_name).toBe('Désiré Doué');

    // Q3: UCL vs Domestic
    const q3 = await request(server)
      .get('/api/v1/analytics/ucl-vs-domestic?page=1&limit=20&domestic_competition_id=ES1')
      .expect(200);
    expect(q3.body.data).toHaveLength(1);
    expect(q3.body.data[0].goals_per_90_delta).toBe(0.21);

    // Q4: Super-Subs
    const q4 = await request(server)
      .get('/api/v1/analytics/super-subs?page=1&limit=20&competition_id=ES1')
      .expect(200);
    expect(q4.body.data).toHaveLength(1);
    expect(q4.body.data[0].player_name).toBe('Raphinha');
  });

  it('caches Gold queries in Redis and invalidates them when a transfer or player changes', async () => {
    const server = ctx.app.getHttpServer();

    // 1st Q1 GET misses Redis and reads Mongo (find + countDocuments = 2 reads)
    await request(server).get('/api/v1/analytics/club-roi?page=1&limit=20').expect(200);
    expect(ctx.models.clubRoi.readCount).toBe(2);

    // 2nd Q1 GET hits Redis (no extra Mongo reads)
    await request(server).get('/api/v1/analytics/club-roi?page=1&limit=20').expect(200);
    expect(ctx.models.clubRoi.readCount).toBe(2);

    // Mutate transfers -> triggers SCAN/DEL on mercatoiq:transfers:* and mercatoiq:analytics:*
    await request(server)
      .post('/api/v1/transfers')
      .send({
        player_id: 50202,
        season: 2024,
        competition_id: 'ES1',
        from_club_id: 15,
        from_club_name: 'Leeds United',
        to_club_id: 131,
        to_club_name: 'FC Barcelona',
        transfer_date: '2024-07-15',
        transfer_fee_eur: 58_000_000,
        transfer_type: 'permanent',
      })
      .expect(201);

    expect(
      ctx.redis.storedKeys().some((k) => k.startsWith('mercatoiq:analytics:')),
    ).toBe(false);

    // Subsequent Q1 GET must re-query Mongo rather than returning stale cache
    await request(server).get('/api/v1/analytics/club-roi?page=1&limit=20').expect(200);
    expect(ctx.models.clubRoi.readCount).toBe(4);
  });
});
