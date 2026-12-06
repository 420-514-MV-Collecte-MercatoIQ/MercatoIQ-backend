import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectModel } from "@nestjs/mongoose";
import { Cron, CronExpression } from "@nestjs/schedule";
import { ChildProcess, spawn } from "child_process";
import { randomUUID } from "crypto";
import { Model } from "mongoose";
import * as path from "path";
import { CACHE_PREFIXES, RedisCacheService } from "../cache";
import { getPipelineConfig, PipelineConfig } from "../config/pipeline.config";
import {
  ActivePipelineRun,
  PIPELINE_LAYERS,
  PIPELINE_TRIGGERS,
  PipelineAcceptedResult,
  PipelineLayer,
  PipelineRunResult,
  PipelineStatus,
  PipelineTrigger,
  PipelineTriggerOptions,
} from "./pipeline.types";
import {
  PipelineLog,
  PipelineLogDocument,
} from "./schemas/pipeline-log.schema";

const MAX_CAPTURED_OUTPUT_CHARS = 16_384;
const MAX_ERROR_MESSAGE_CHARS = 1_000;
const FORCE_KILL_GRACE_MS = 5_000;
const RUN_ID_STDOUT_REGEX =
  /\[MercatoIQ Pipeline\]\s+Run\s+([0-9a-f-]{36})\s+started/i;

interface SpawnOutcome {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdoutTail: string;
  stderrTail: string;
  parsedRunId: string | null;
  spawnError: Error | null;
  timedOut: boolean;
}

@Injectable()
export class PipelineService implements OnModuleDestroy {
  private readonly logger = new Logger(PipelineService.name);
  private isRunning = false;
  private activeRun: ActivePipelineRun | null = null;
  private activeChild: ChildProcess | null = null;
  private pendingCrudGoldRefresh = false;
  private isShuttingDown = false;

  constructor(
    @InjectModel(PipelineLog.name)
    private readonly pipelineLogModel: Model<PipelineLogDocument>,
    private readonly configService: ConfigService,
    @Optional() private readonly cacheService?: RedisCacheService,
  ) {}

  getStatus(): PipelineStatus {
    return {
      isRunning: this.isRunning,
      activeRun: this.activeRun ? { ...this.activeRun } : null,
    };
  }

  async getRecentLogs(limit = 20): Promise<PipelineLog[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
    return this.pipelineLogModel
      .find()
      .sort({ started_at: -1 })
      .limit(safeLimit)
      .lean<PipelineLog[]>()
      .exec();
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM, {
    name: "daily-mercatoiq-pipeline",
  })
  async handleScheduledPipelineRun(): Promise<void> {
    const config = getPipelineConfig(this.configService);
    if (!config.cronEnabled || this.isShuttingDown) {
      return;
    }

    try {
      await this.triggerRun("cron", "all");
    } catch (err: unknown) {
      if (err instanceof ConflictException) {
        this.logger.warn(
          "Skipping scheduled cron pipeline run: another pipeline run is already in progress",
        );
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Scheduled cron pipeline run failed unexpectedly: ${msg}`);
    }
  }

  startRunAsync(
    trigger: PipelineTrigger,
    layer: PipelineLayer = "all",
    options?: PipelineTriggerOptions,
  ): PipelineAcceptedResult {
    this.validateRunArguments(trigger, layer);

    if (this.isRunning) {
      throw new ConflictException(
        "A pipeline run is already in progress. Please wait for it to finish.",
      );
    }

    // triggerRun acquires the in-memory lock synchronously before its first await
    const runPromise = this.triggerRun(trigger, layer, options);
    const startedAt = this.activeRun?.startedAt ?? new Date();

    void runPromise.catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `Background pipeline run failed unexpectedly (trigger=${trigger}, layer=${layer}): ${msg}`,
      );
    });

    return {
      status: "accepted",
      trigger,
      layer,
      startedAt,
      message: `Pipeline run started in background (trigger=${trigger}, layer=${layer})`,
    };
  }

  triggerCrudGoldRefresh(): void {
    if (this.isShuttingDown) {
      return;
    }

    if (this.isRunning) {
      this.pendingCrudGoldRefresh = true;
      this.logger.log(
        "Pipeline is currently running; queued one incremental Gold refresh after completion",
      );
      return;
    }

    void this.triggerRun("crud", "gold").catch((err: unknown) => {
      if (err instanceof ConflictException) {
        this.pendingCrudGoldRefresh = true;
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Async CRUD Gold refresh failed unexpectedly: ${msg}`);
    });
  }

  async triggerRun(
    trigger: PipelineTrigger,
    layer: PipelineLayer = "all",
    options?: PipelineTriggerOptions,
  ): Promise<PipelineRunResult> {
    this.validateRunArguments(trigger, layer);

    // Acquire lock synchronously before any await so concurrent callers cannot race
    if (this.isRunning) {
      throw new ConflictException(
        "A pipeline run is already in progress. Please wait for it to finish.",
      );
    }

    const startedAt = new Date();
    this.isRunning = true;
    this.activeRun = { trigger, layer, startedAt };

    try {
      const config = getPipelineConfig(this.configService);
      const args = this.buildSpawnArgs(config, trigger, layer, options);

      this.logger.log(
        `Starting Python pipeline (trigger=${trigger}, layer=${layer})`,
      );

      const outcome = await this.executePythonProcess(config, args);
      const completedAt = new Date();
      const wallDurationMs = Math.max(
        0,
        completedAt.getTime() - startedAt.getTime(),
      );
      const succeeded =
        !outcome.spawnError && !outcome.timedOut && outcome.exitCode === 0;

      const failureReason = succeeded
        ? null
        : this.buildFailureMessage(outcome, config.timeoutMs);

      const log = await this.reconcilePipelineLog({
        trigger,
        layer,
        startedAt,
        completedAt,
        durationMs: wallDurationMs,
        succeeded,
        parsedRunId: outcome.parsedRunId,
        failureReason,
      });

      const finalStatus: "success" | "failed" = succeeded ? "success" : "failed";
      const durationMs = log?.duration_ms ?? wallDurationMs;
      const recordsProcessed = log?.records_processed ?? 0;
      const errorMessage = succeeded
        ? null
        : log?.error_message || failureReason;

      if (succeeded) {
        await this.purgeCachesAfterRun(layer);
        this.logger.log(
          `Pipeline run completed (run_id=${log?.run_id ?? outcome.parsedRunId ?? "unknown"}, trigger=${trigger}, layer=${layer}, duration=${durationMs}ms, records=${recordsProcessed})`,
        );
      } else {
        this.logger.error(
          `Pipeline run failed (run_id=${log?.run_id ?? outcome.parsedRunId ?? "unknown"}, trigger=${trigger}, layer=${layer}, exitCode=${outcome.exitCode ?? "null"}, error=${errorMessage})`,
        );
      }

      return {
        runId: log?.run_id ?? outcome.parsedRunId,
        trigger,
        layer,
        status: finalStatus,
        exitCode: outcome.exitCode,
        signal: outcome.signal,
        durationMs,
        recordsProcessed,
        startedAt: log?.started_at ? new Date(log.started_at) : startedAt,
        completedAt: log?.completed_at
          ? new Date(log.completed_at)
          : completedAt,
        errorMessage,
        log,
      };
    } finally {
      this.isRunning = false;
      this.activeRun = null;
      this.activeChild = null;

      if (this.pendingCrudGoldRefresh && !this.isShuttingDown) {
        this.pendingCrudGoldRefresh = false;
        setImmediate(() => {
          this.triggerCrudGoldRefresh();
        });
      }
    }
  }

  onModuleDestroy(): void {
    this.isShuttingDown = true;
    this.pendingCrudGoldRefresh = false;

    if (
      this.activeChild &&
      this.activeChild.exitCode === null &&
      this.activeChild.signalCode === null
    ) {
      this.logger.warn(
        `Stopping active pipeline process (pid=${this.activeChild.pid ?? "unknown"}) during shutdown`,
      );
      this.activeChild.kill("SIGTERM");
    }
  }

  private async purgeCachesAfterRun(layer: PipelineLayer): Promise<void> {
    if (!this.cacheService) {
      return;
    }

    try {
      const deleted =
        layer === "gold"
          ? await this.cacheService.invalidatePattern(CACHE_PREFIXES.ANALYTICS)
          : await this.cacheService.invalidateDomainCaches("all");

      this.logger.log(
        `Purged ${deleted} Redis cache key(s) after pipeline run (layer=${layer})`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to purge Redis cache after pipeline run: ${msg}`);
    }
  }

  private validateRunArguments(
    trigger: PipelineTrigger,
    layer: PipelineLayer,
  ): void {
    if (!PIPELINE_TRIGGERS.includes(trigger)) {
      throw new BadRequestException(
        `Invalid pipeline trigger "${String(trigger)}". Expected one of: ${PIPELINE_TRIGGERS.join(", ")}`,
      );
    }

    if (!PIPELINE_LAYERS.includes(layer)) {
      throw new BadRequestException(
        `Invalid pipeline layer "${String(layer)}". Expected one of: ${PIPELINE_LAYERS.join(", ")}`,
      );
    }
  }

  private buildSpawnArgs(
    config: PipelineConfig,
    trigger: PipelineTrigger,
    layer: PipelineLayer,
    options?: PipelineTriggerOptions,
  ): string[] {
    const args = [config.scriptPath, "--trigger", trigger, "--layer", layer];

    if (options?.offline ?? config.offlineDefault) {
      args.push("--offline");
    }

    if (
      typeof options?.limit === "number" &&
      Number.isInteger(options.limit) &&
      options.limit > 0
    ) {
      args.push("--limit", String(options.limit));
    }

    return args;
  }

  private executePythonProcess(
    config: PipelineConfig,
    args: string[],
  ): Promise<SpawnOutcome> {
    return new Promise<SpawnOutcome>((resolve) => {
      let stdoutTail = "";
      let stderrTail = "";
      let parsedRunId: string | null = null;
      let timedOut = false;
      let settled = false;
      let forceKillTimer: NodeJS.Timeout | null = null;

      let child: ChildProcess;
      try {
        child = spawn(config.pythonBin, args, {
          cwd: path.dirname(config.scriptPath),
          env: { ...process.env },
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (err: unknown) {
        const spawnError =
          err instanceof Error ? err : new Error(String(err));
        resolve({
          exitCode: null,
          signal: null,
          stdoutTail: "",
          stderrTail: "",
          parsedRunId: null,
          spawnError,
          timedOut: false,
        });
        return;
      }

      this.activeChild = child;
      if (this.activeRun && child.pid) {
        this.activeRun.pid = child.pid;
      }

      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        this.logger.error(
          `Pipeline process timed out after ${config.timeoutMs}ms; sending SIGTERM`,
        );
        child.kill("SIGTERM");

        forceKillTimer = setTimeout(() => {
          if (
            !settled &&
            child.exitCode === null &&
            child.signalCode === null
          ) {
            this.logger.error(
              `Pipeline process did not exit after SIGTERM; sending SIGKILL`,
            );
            child.kill("SIGKILL");
          }
        }, FORCE_KILL_GRACE_MS);
        forceKillTimer.unref?.();
      }, config.timeoutMs);
      timeoutTimer.unref?.();

      const finish = (outcome: SpawnOutcome) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeoutTimer);
        if (forceKillTimer) {
          clearTimeout(forceKillTimer);
        }
        resolve(outcome);
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stdoutTail = this.appendTail(stdoutTail, text);

        if (!parsedRunId) {
          const match = RUN_ID_STDOUT_REGEX.exec(text);
          if (match?.[1]) {
            parsedRunId = match[1];
          }
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stderrTail = this.appendTail(stderrTail, text);
      });

      child.on("error", (spawnError: Error) => {
        finish({
          exitCode: null,
          signal: null,
          stdoutTail,
          stderrTail,
          parsedRunId,
          spawnError,
          timedOut,
        });
      });

      child.on(
        "close",
        (exitCode: number | null, signal: NodeJS.Signals | null) => {
          finish({
            exitCode,
            signal,
            stdoutTail,
            stderrTail,
            parsedRunId,
            spawnError: null,
            timedOut,
          });
        },
      );
    });
  }

  private async reconcilePipelineLog(params: {
    trigger: PipelineTrigger;
    layer: PipelineLayer;
    startedAt: Date;
    completedAt: Date;
    durationMs: number;
    succeeded: boolean;
    parsedRunId: string | null;
    failureReason: string | null;
  }): Promise<PipelineLog | null> {
    try {
      let existingLog: PipelineLog | null = null;

      if (params.parsedRunId) {
        existingLog = await this.pipelineLogModel
          .findOne({ run_id: params.parsedRunId })
          .lean<PipelineLog>()
          .exec();
      } else {
        // Fallback lookup in case stdout was truncated or buffered before exit
        const searchWindowStart = new Date(params.startedAt.getTime() - 1_000);
        existingLog = await this.pipelineLogModel
          .findOne({
            trigger_type: params.trigger,
            layer: params.layer,
            started_at: { $gte: searchWindowStart },
          })
          .sort({ started_at: -1 })
          .lean<PipelineLog>()
          .exec();
      }

      if (existingLog) {
        // If Python exited abruptly while its log was still marked "running", finalize it
        if (!params.succeeded && existingLog.status === "running") {
          const updated = await this.pipelineLogModel
            .findOneAndUpdate(
              { run_id: existingLog.run_id },
              {
                $set: {
                  status: "failed",
                  duration_ms: params.durationMs,
                  error_message: params.failureReason,
                  completed_at: params.completedAt,
                },
              },
              { new: true },
            )
            .lean<PipelineLog>()
            .exec();
          return updated ?? existingLog;
        }
        return existingLog;
      }

      // If Python failed before it could insert a log (e.g. ENOENT or import crash), record it
      if (!params.succeeded) {
        const fallbackDoc = await this.pipelineLogModel.create({
          run_id: params.parsedRunId ?? randomUUID(),
          trigger_type: params.trigger,
          layer: params.layer,
          status: "failed",
          started_at: params.startedAt,
          completed_at: params.completedAt,
          duration_ms: params.durationMs,
          records_processed: 0,
          error_message: params.failureReason,
          details: {},
        });
        return fallbackDoc.toObject() as PipelineLog;
      }

      return null;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to reconcile pipeline_logs in MongoDB: ${msg}`);
      return null;
    }
  }

  private buildFailureMessage(
    outcome: SpawnOutcome,
    timeoutMs: number,
  ): string {
    if (outcome.timedOut) {
      return `Pipeline process timed out after ${timeoutMs}ms`;
    }
    if (outcome.spawnError) {
      return `Failed to spawn Python pipeline: ${outcome.spawnError.message}`;
    }
    const trimmedStderr = outcome.stderrTail.trim();
    if (trimmedStderr) {
      return trimmedStderr.slice(-MAX_ERROR_MESSAGE_CHARS);
    }
    if (outcome.signal) {
      return `Pipeline process terminated by signal ${outcome.signal}`;
    }
    return `Pipeline process exited with code ${outcome.exitCode ?? "unknown"}`;
  }

  private appendTail(current: string, addition: string): string {
    const combined = current + addition;
    if (combined.length <= MAX_CAPTURED_OUTPUT_CHARS) {
      return combined;
    }
    return combined.slice(-MAX_CAPTURED_OUTPUT_CHARS);
  }
}
