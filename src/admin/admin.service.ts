import { Injectable, Logger, Optional } from "@nestjs/common";
import { InjectConnection, InjectModel } from "@nestjs/mongoose";
import { Connection, Model } from "mongoose";
import { RedisCacheService } from "../cache";
import { PipelineService } from "../pipeline/pipeline.service";
import { PipelineRunStatus, PipelineTrigger } from "../pipeline/pipeline.types";
import {
  PipelineLog,
  PipelineLogDocument,
} from "../pipeline/schemas/pipeline-log.schema";
import {
  AdminMetricsResponseDto,
  MedallionCollectionBreakdownDto,
  RedisMetricsDto,
  TriggerBreakdownDto,
} from "./dto/admin-metrics.dto";

const BRONZE_COLLECTIONS = [
  "bronze_competitions",
  "bronze_clubs",
  "bronze_players",
  "bronze_games",
  "bronze_appearances",
  "bronze_game_events",
  "bronze_player_valuations",
  "bronze_transfers",
] as const;

const SILVER_COLLECTIONS = [
  "silver_players",
  "silver_appearances",
  "silver_transfers",
] as const;

const GOLD_COLLECTIONS = [
  "gold_club_transfer_roi",
  "gold_undervalued_scouting",
  "gold_ucl_vs_domestic",
  "gold_super_subs",
] as const;

interface TriggerStatusAggregateRow {
  _id: {
    trigger_type: PipelineTrigger;
    status: PipelineRunStatus;
  };
  count: number;
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(PipelineLog.name)
    private readonly pipelineLogModel: Model<PipelineLogDocument>,
    private readonly pipelineService: PipelineService,
    @Optional() private readonly cacheService?: RedisCacheService,
  ) {}

  async getMetrics(recentLimit = 20): Promise<AdminMetricsResponseDto> {
    const safeLimit = Math.min(Math.max(Math.trunc(recentLimit) || 20, 1), 100);

    const [
      bronzeCollections,
      silverCollections,
      goldCollections,
      recentRuns,
      lastFinishedRun,
      triggerAggRows,
      redisStats,
    ] = await Promise.all([
      this.countLayerCollections(BRONZE_COLLECTIONS),
      this.countLayerCollections(SILVER_COLLECTIONS),
      this.countLayerCollections(GOLD_COLLECTIONS),
      this.pipelineService.getRecentLogs(safeLimit),
      this.pipelineLogModel
        .findOne({ status: { $in: ["success", "failed"] } })
        .sort({ started_at: -1 })
        .select("duration_ms")
        .lean<{ duration_ms?: number }>()
        .exec(),
      this.pipelineLogModel
        .aggregate<TriggerStatusAggregateRow>([
          { $match: { status: { $in: ["success", "failed"] } } },
          {
            $group: {
              _id: {
                trigger_type: "$trigger_type",
                status: "$status",
              },
              count: { $sum: 1 },
            },
          },
        ])
        .exec(),
      this.getRedisMetrics(),
    ]);

    const bronzeTotal = this.sumCounts(bronzeCollections);
    const silverTotal = this.sumCounts(silverCollections);
    const goldTotal = this.sumCounts(goldCollections);

    const { triggerBreakdown, successRatePct } =
      this.computeTriggerBreakdownAndSuccessRate(triggerAggRows);

    const collections: MedallionCollectionBreakdownDto = {
      bronze: bronzeCollections,
      silver: silverCollections,
      gold: goldCollections,
    };

    const { isRunning } = this.pipelineService.getStatus();

    return {
      counts: {
        bronze: bronzeTotal,
        silver: silverTotal,
        gold: goldTotal,
      },
      collections,
      totalUniqueBronzeObservations: bronzeTotal,
      lastRunDurationMs:
        typeof lastFinishedRun?.duration_ms === "number"
          ? lastFinishedRun.duration_ms
          : null,
      successRatePct,
      isRunning,
      recentRuns,
      triggerBreakdown,
      redis: redisStats,
    };
  }

  private async countLayerCollections(
    collectionNames: readonly string[],
  ): Promise<Record<string, number>> {
    const entries = await Promise.all(
      collectionNames.map(async (name) => [
        name,
        await this.countSingleCollection(name),
      ]),
    );

    return Object.fromEntries(entries) as Record<string, number>;
  }

  private async countSingleCollection(name: string): Promise<number> {
    if (!this.connection?.db) {
      return 0;
    }

    try {
      return await this.connection.db.collection(name).countDocuments();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to count collection "${name}": ${msg}`);
      return 0;
    }
  }

  private sumCounts(countsByCollection: Record<string, number>): number {
    return Object.values(countsByCollection).reduce(
      (sum, count) => sum + count,
      0,
    );
  }

  private computeTriggerBreakdownAndSuccessRate(
    rows: TriggerStatusAggregateRow[],
  ): {
    triggerBreakdown: TriggerBreakdownDto;
    successRatePct: number;
  } {
    const triggerBreakdown: TriggerBreakdownDto = {
      cron: { success: 0, failed: 0 },
      manual: { success: 0, failed: 0 },
      crud: { success: 0, failed: 0 },
    };

    let totalSuccess = 0;
    let totalFailed = 0;

    for (const row of rows) {
      const trigger = row._id?.trigger_type;
      const status = row._id?.status;
      const count = row.count ?? 0;

      if (status === "success") {
        totalSuccess += count;
        if (trigger && trigger in triggerBreakdown) {
          triggerBreakdown[trigger].success += count;
        }
      } else if (status === "failed") {
        totalFailed += count;
        if (trigger && trigger in triggerBreakdown) {
          triggerBreakdown[trigger].failed += count;
        }
      }
    }

    const totalCompleted = totalSuccess + totalFailed;
    const successRatePct =
      totalCompleted > 0
        ? Number(((totalSuccess / totalCompleted) * 100).toFixed(2))
        : 0;

    return { triggerBreakdown, successRatePct };
  }

  private async getRedisMetrics(): Promise<RedisMetricsDto> {
    if (!this.cacheService) {
      return {
        connected: false,
        status: "disconnected",
        hits: 0,
        misses: 0,
        hitRatePct: 0,
        keyCount: 0,
        ttlSeconds: 0,
      };
    }

    const stats = await this.cacheService.getCacheStats();
    return {
      connected: stats.status === "connected",
      ...stats,
    };
  }
}
