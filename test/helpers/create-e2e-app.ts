import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { AnalyticsController } from '../../src/analytics/analytics.controller';
import { AnalyticsService } from '../../src/analytics/analytics.service';
import { configureApp } from '../../src/app.setup';
import { REDIS_CLIENT, RedisCacheService } from '../../src/cache';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import {
  GoldClubTransferRoi,
  GoldSuperSubs,
  GoldUclVsDomestic,
  GoldUndervaluedScouting,
} from '../../src/database/schemas/gold';
import {
  SilverAppearance,
  SilverPlayer,
  SilverTransfer,
} from '../../src/database/schemas/silver';
import { PipelineService } from '../../src/pipeline/pipeline.service';
import { PlayersController } from '../../src/players/players.controller';
import { PlayersService } from '../../src/players/players.service';
import { TransfersController } from '../../src/transfers/transfers.controller';
import { TransfersService } from '../../src/transfers/transfers.service';
import {
  createInMemoryModel,
  InMemoryModel,
  InMemoryRedisClient,
} from './in-memory-stores';

export interface E2eContext {
  app: INestApplication;
  redis: InMemoryRedisClient;
  cacheService: RedisCacheService;
  pipelineMock: { triggerCrudGoldRefresh: jest.Mock };
  models: {
    player: InMemoryModel<Record<string, any>>;
    transfer: InMemoryModel<Record<string, any>>;
    appearance: InMemoryModel<Record<string, any>>;
    clubRoi: InMemoryModel<Record<string, any>>;
    scouting: InMemoryModel<Record<string, any>>;
    uclVsDomestic: InMemoryModel<Record<string, any>>;
    superSubs: InMemoryModel<Record<string, any>>;
  };
  resetAll: () => void;
}

export function buildSeedData() {
  const players = [
    {
      _id: '67461d90f8c1e2a4b9000001',
      player_id: 342229,
      player_name: 'Kylian Mbappé',
      position: 'Attack',
      sub_position: 'Centre-Forward',
      nationality: 'France',
      competition_id: 'ES1',
      season: 2024,
      current_club: { club_id: 418, club_name: 'Real Madrid' },
      current_market_value_eur: 170_000_000,
      highest_market_value_eur: 200_000_000,
    },
    {
      _id: '67461d90f8c1e2a4b9000002',
      player_id: 581678,
      player_name: 'Jude Bellingham',
      position: 'Midfield',
      sub_position: 'Attacking Midfield',
      nationality: 'England',
      competition_id: 'ES1',
      season: 2024,
      current_club: { club_id: 418, club_name: 'Real Madrid' },
      current_market_value_eur: 180_000_000,
      highest_market_value_eur: 180_000_000,
    },
    {
      _id: '67461d90f8c1e2a4b9000003',
      player_id: 811779,
      player_name: 'João Neves',
      position: 'Midfield',
      sub_position: 'Central Midfield',
      nationality: 'Portugal',
      competition_id: 'FR1',
      season: 2024,
      current_club: { club_id: 583, club_name: 'Paris Saint-Germain' },
      current_market_value_eur: 65_000_000,
      highest_market_value_eur: 65_000_000,
    },
  ];

  const transfers = [
    {
      _id: '67461d90f8c1e2a4b9012345',
      player_id: 811779,
      season: 2024,
      competition_id: 'FR1',
      position: 'Midfield',
      from_club_id: 294,
      from_club_name: 'SL Benfica',
      to_club_id: 583,
      to_club_name: 'Paris Saint-Germain',
      transfer_date: new Date('2024-08-05T00:00:00.000Z'),
      transfer_fee_eur: 60_000_000,
      market_value_at_transfer_eur: 55_000_000,
      transfer_type: 'permanent',
    },
    {
      _id: '67461d90f8c1e2a4b9012346',
      player_id: 581678,
      season: 2023,
      competition_id: 'ES1',
      position: 'Midfield',
      from_club_id: 16,
      from_club_name: 'Borussia Dortmund',
      to_club_id: 418,
      to_club_name: 'Real Madrid',
      transfer_date: new Date('2023-07-01T00:00:00.000Z'),
      transfer_fee_eur: 103_000_000,
      market_value_at_transfer_eur: 120_000_000,
      transfer_type: 'permanent',
    },
  ];

  const appearances = [
    { _id: '67461d90f8c1e2a4b9020001', season: 2024, competition_id: 'ES1', position: 'Attack' },
    { _id: '67461d90f8c1e2a4b9020002', season: 2024, competition_id: 'FR1', position: 'Midfield' },
  ];

  const clubRoi = [
    {
      _id: '67461d90f8c1e2a4b9030001',
      club_id: 15,
      club_name: 'Bayer 04 Leverkusen',
      season: 2024,
      competition_id: 'L1',
      total_fees_paid_eur: 81_000_000,
      total_value_gain_eur: 147_000_000,
      roi: 1.824,
      computed_at: new Date('2026-12-01T10:00:00.000Z'),
    },
    {
      _id: '67461d90f8c1e2a4b9030002',
      club_id: 11,
      club_name: 'Arsenal FC',
      season: 2024,
      competition_id: 'GB1',
      total_fees_paid_eur: 110_000_000,
      total_value_gain_eur: 126_000_000,
      roi: 1.148,
      computed_at: new Date('2026-12-01T10:00:00.000Z'),
    },
  ];

  const scouting = [
    {
      _id: '67461d90f8c1e2a4b9040001',
      player_id: 743595,
      player_name: 'Désiré Doué',
      season: 2024,
      competition_id: 'FR1',
      position: 'Attack',
      market_value_eur: 60_000_000,
      estimated_value_eur: 92_000_000,
      undervalue_ratio: 1.53,
      computed_at: new Date('2026-12-01T11:00:00.000Z'),
    },
    {
      _id: '67461d90f8c1e2a4b9040002',
      player_id: 811779,
      player_name: 'João Neves',
      season: 2024,
      competition_id: 'FR1',
      position: 'Midfield',
      market_value_eur: 65_000_000,
      estimated_value_eur: 84_000_000,
      undervalue_ratio: 1.29,
      computed_at: new Date('2026-12-01T11:00:00.000Z'),
    },
  ];

  const uclVsDomestic = [
    {
      _id: '67461d90f8c1e2a4b9050001',
      player_id: 342229,
      player_name: 'Kylian Mbappé',
      season: 2024,
      position: 'Attack',
      club_id: 418,
      club_name: 'Real Madrid',
      domestic_competition_id: 'ES1',
      ucl_goals_per_90: 0.92,
      domestic_goals_per_90: 0.71,
      goals_per_90_delta: 0.21,
      computed_at: new Date('2026-12-01T12:00:00.000Z'),
    },
  ];

  const superSubs = [
    {
      _id: '67461d90f8c1e2a4b9060001',
      player_id: 50202,
      player_name: 'Raphinha',
      season: 2024,
      competition_id: 'ES1',
      position: 'Attack',
      club_id: 131,
      super_sub_score: 94.5,
      computed_at: new Date('2026-12-01T12:00:00.000Z'),
    },
  ];

  return { players, transfers, appearances, clubRoi, scouting, uclVsDomestic, superSubs };
}

export async function createE2eApp(): Promise<E2eContext> {
  const seeds = buildSeedData();
  const redis = new InMemoryRedisClient();
  const pipelineMock = { triggerCrudGoldRefresh: jest.fn() };

  const models = {
    player: createInMemoryModel(seeds.players, { uniqueKey: 'player_id' }),
    transfer: createInMemoryModel(seeds.transfers),
    appearance: createInMemoryModel(seeds.appearances),
    clubRoi: createInMemoryModel(seeds.clubRoi),
    scouting: createInMemoryModel(seeds.scouting),
    uclVsDomestic: createInMemoryModel(seeds.uclVsDomestic),
    superSubs: createInMemoryModel(seeds.superSubs),
  };

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
    controllers: [PlayersController, TransfersController, AnalyticsController],
    providers: [
      PlayersService,
      TransfersService,
      AnalyticsService,
      RedisCacheService,
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
      { provide: REDIS_CLIENT, useValue: redis },
      { provide: PipelineService, useValue: pipelineMock },
      { provide: getModelToken(SilverPlayer.name), useValue: models.player },
      { provide: getModelToken(SilverTransfer.name), useValue: models.transfer },
      { provide: getModelToken(SilverAppearance.name), useValue: models.appearance },
      { provide: getModelToken(GoldClubTransferRoi.name), useValue: models.clubRoi },
      { provide: getModelToken(GoldUndervaluedScouting.name), useValue: models.scouting },
      { provide: getModelToken(GoldUclVsDomestic.name), useValue: models.uclVsDomestic },
      { provide: getModelToken(GoldSuperSubs.name), useValue: models.superSubs },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const cacheService = moduleRef.get(RedisCacheService);

  const resetAll = () => {
    const fresh = buildSeedData();
    models.player.setDocs(fresh.players);
    models.transfer.setDocs(fresh.transfers);
    models.appearance.setDocs(fresh.appearances);
    models.clubRoi.setDocs(fresh.clubRoi);
    models.scouting.setDocs(fresh.scouting);
    models.uclVsDomestic.setDocs(fresh.uclVsDomestic);
    models.superSubs.setDocs(fresh.superSubs);
    Object.values(models).forEach((m) => m.resetReadCount());
    redis.resetAll();
    pipelineMock.triggerCrudGoldRefresh.mockClear();
  };

  return { app, redis, cacheService, pipelineMock, models, resetAll };
}
