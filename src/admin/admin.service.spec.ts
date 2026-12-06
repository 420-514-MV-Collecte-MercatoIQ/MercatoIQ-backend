import { getConnectionToken, getModelToken } from "@nestjs/mongoose";
import { Test, TestingModule } from "@nestjs/testing";
import { RedisCacheService } from "../cache";
import { PipelineService } from "../pipeline/pipeline.service";
import { PipelineLog } from "../pipeline/schemas/pipeline-log.schema";
import { AdminService } from "./admin.service";

describe("AdminService", () => {
  let service: AdminService;
  let collectionCounts: Record<string, number>;
  let mockConnection: any;
  let mockLogModel: any;
  let mockPipelineService: {
    getRecentLogs: jest.Mock;
    getStatus: jest.Mock;
  };
  let mockCacheService: {
    getCacheStats: jest.Mock;
  };

  const buildModule = async (withCache = true) => {
    collectionCounts = {
      bronze_competitions: 6,
      bronze_clubs: 120,
      bronze_players: 4500,
      bronze_games: 8200,
      bronze_appearances: 65000,
      bronze_game_events: 15000,
      bronze_player_valuations: 9594,
      bronze_transfers: 3000,
      silver_players: 4500,
      silver_appearances: 91000,
      silver_transfers: 3000,
      gold_club_transfer_roi: 420,
      gold_undervalued_scouting: 310,
      gold_ucl_vs_domestic: 280,
      gold_super_subs: 250,
    };

    mockConnection = {
      db: {
        collection: jest.fn((name: string) => ({
          countDocuments: jest.fn().mockImplementation(async () => {
            if (name in collectionCounts) {
              return collectionCounts[name];
            }
            throw new Error(`Missing collection ${name}`);
          }),
        })),
      },
    };

    mockLogModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({ duration_ms: 84210 }),
      }),
      aggregate: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue([
          { _id: { trigger_type: "cron", status: "success" }, count: 3 },
          { _id: { trigger_type: "cron", status: "failed" }, count: 1 },
          { _id: { trigger_type: "manual", status: "success" }, count: 2 },
          { _id: { trigger_type: "crud", status: "success" }, count: 1 },
          { _id: { trigger_type: "crud", status: "failed" }, count: 1 },
        ]),
      }),
    };

    mockPipelineService = {
      getRecentLogs: jest.fn().mockResolvedValue([
        {
          run_id: "run-1",
          trigger_type: "cron",
          layer: "all",
          status: "success",
          started_at: new Date("2026-12-05T03:00:00.000Z"),
          duration_ms: 84210,
          records_processed: 105420,
          error_message: null,
        },
      ]),
      getStatus: jest.fn().mockReturnValue({ isRunning: false, activeRun: null }),
    };

    mockCacheService = {
      getCacheStats: jest.fn().mockResolvedValue({
        status: "connected",
        hits: 42,
        misses: 8,
        hitRatePct: 84,
        keyCount: 14,
        ttlSeconds: 300,
      }),
    };

    const providers: any[] = [
      AdminService,
      { provide: getConnectionToken(), useValue: mockConnection },
      { provide: getModelToken(PipelineLog.name), useValue: mockLogModel },
      { provide: PipelineService, useValue: mockPipelineService },
    ];
    if (withCache) {
      providers.push({ provide: RedisCacheService, useValue: mockCacheService });
    }

    const module: TestingModule = await Test.createTestingModule({
      providers,
    }).compile();

    service = module.get<AdminService>(AdminService);
  };

  beforeEach(async () => {
    await buildModule(true);
  });

  it("aggregates Bronze/Silver/Gold counts, successRatePct, triggerBreakdown, and Redis stats", async () => {
    const metrics = await service.getMetrics(15);

    expect(mockPipelineService.getRecentLogs).toHaveBeenCalledWith(15);
    expect(metrics.counts).toEqual({
      bronze: 105420,
      silver: 98500,
      gold: 1260,
    });
    expect(metrics.totalUniqueBronzeObservations).toBe(105420);
    expect(metrics.collections.bronze.bronze_appearances).toBe(65000);
    expect(metrics.collections.silver.silver_players).toBe(4500);
    expect(metrics.collections.gold.gold_super_subs).toBe(250);
    expect(metrics.lastRunDurationMs).toBe(84210);
    expect(metrics.successRatePct).toBe(75);
    expect(metrics.isRunning).toBe(false);
    expect(metrics.recentRuns).toHaveLength(1);
    expect(metrics.triggerBreakdown).toEqual({
      cron: { success: 3, failed: 1 },
      manual: { success: 2, failed: 0 },
      crud: { success: 1, failed: 1 },
    });
    expect(metrics.redis).toEqual({
      connected: true,
      status: "connected",
      hits: 42,
      misses: 8,
      hitRatePct: 84,
      keyCount: 14,
      ttlSeconds: 300,
    });
  });

  it("handles empty pipeline_logs, disconnected Redis, and missing collections gracefully", async () => {
    await buildModule(false);
    delete collectionCounts.bronze_games;
    mockLogModel.findOne.mockReturnValueOnce({
      sort: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(null),
    });
    mockLogModel.aggregate.mockReturnValueOnce({
      exec: jest.fn().mockResolvedValue([]),
    });
    mockPipelineService.getRecentLogs.mockResolvedValueOnce([]);
    mockPipelineService.getStatus.mockReturnValueOnce({
      isRunning: true,
      activeRun: { trigger: "manual", layer: "all", startedAt: new Date() },
    });

    const metrics = await service.getMetrics();

    expect(metrics.collections.bronze.bronze_games).toBe(0);
    expect(metrics.lastRunDurationMs).toBeNull();
    expect(metrics.successRatePct).toBe(0);
    expect(metrics.isRunning).toBe(true);
    expect(metrics.triggerBreakdown).toEqual({
      cron: { success: 0, failed: 0 },
      manual: { success: 0, failed: 0 },
      crud: { success: 0, failed: 0 },
    });
    expect(metrics.redis).toEqual({
      connected: false,
      status: "disconnected",
      hits: 0,
      misses: 0,
      hitRatePct: 0,
      keyCount: 0,
      ttlSeconds: 0,
    });
  });

  it("returns 0 counts when MongoDB connection db handle is unavailable", async () => {
    mockConnection.db = undefined;
    const metrics = await service.getMetrics();
    expect(metrics.counts).toEqual({ bronze: 0, silver: 0, gold: 0 });
  });
});
