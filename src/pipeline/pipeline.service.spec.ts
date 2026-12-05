import { BadRequestException, ConflictException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { getModelToken } from "@nestjs/mongoose";
import { Test, TestingModule } from "@nestjs/testing";
import { EventEmitter } from "events";
import * as path from "path";
import { CACHE_PREFIXES, RedisCacheService } from "../cache";
import { PipelineService } from "./pipeline.service";
import { PipelineLog } from "./schemas/pipeline-log.schema";

jest.mock("child_process", () => ({
  spawn: jest.fn(),
}));

import { spawn } from "child_process";

const mockedSpawn = spawn as jest.Mock;

class FakeChildProcess extends EventEmitter {
  public stdout = new EventEmitter();
  public stderr = new EventEmitter();
  public pid = 43210;
  public exitCode: number | null = null;
  public signalCode: NodeJS.Signals | null = null;
  public killed = false;

  public kill = jest.fn((signal?: NodeJS.Signals) => {
    this.killed = true;
    return true;
  });

  emitClose(code: number | null, signal: NodeJS.Signals | null = null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("close", code, signal);
  }
}

describe("PipelineService", () => {
  let service: PipelineService;
  let configValues: Record<string, string | undefined>;
  let mockLogModel: any;
  let mockCacheService: {
    invalidatePattern: jest.Mock;
    invalidateDomainCaches: jest.Mock;
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    configValues = {
      PYTHON_BIN: "python3",
      PIPELINE_SCRIPT_PATH: "../pipeline/run_pipeline.py",
      PIPELINE_TIMEOUT_MS: "60000",
      PIPELINE_OFFLINE: "false",
      PIPELINE_CRON_ENABLED: "true",
    };

    mockLogModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([]),
      }),
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(null),
      }),
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(null),
      }),
      create: jest.fn().mockImplementation(async (doc) => ({
        toObject: () => doc,
      })),
    };

    mockCacheService = {
      invalidatePattern: jest.fn().mockResolvedValue(3),
      invalidateDomainCaches: jest.fn().mockResolvedValue(7),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PipelineService,
        { provide: getModelToken(PipelineLog.name), useValue: mockLogModel },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((key: string) => configValues[key]) },
        },
        { provide: RedisCacheService, useValue: mockCacheService },
      ],
    }).compile();

    service = module.get<PipelineService>(PipelineService);
  });

  it("reports idle status initially and clamps getRecentLogs limit", async () => {
    expect(service.getStatus()).toEqual({ isRunning: false, activeRun: null });

    const limitSpy = jest.fn().mockReturnThis();
    mockLogModel.find.mockReturnValueOnce({
      sort: jest.fn().mockReturnThis(),
      limit: limitSpy,
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([{ run_id: "r1" }]),
    });

    const logs = await service.getRecentLogs(500);
    expect(limitSpy).toHaveBeenCalledWith(100);
    expect(logs).toEqual([{ run_id: "r1" }]);
  });

  it("rejects invalid trigger or layer with BadRequestException before spawning", async () => {
    await expect(
      service.triggerRun("invalid" as any, "all"),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.triggerRun("manual", "platinum" as any),
    ).rejects.toThrow(BadRequestException);
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it("spawns Python with expected args, reconciles run_id log, purges Redis, and releases lock", async () => {
    const runId = "550e8400-e29b-41d4-a716-446655440000";
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValueOnce(child);

    const mongoDoc = {
      run_id: runId,
      trigger_type: "manual",
      layer: "all",
      status: "success",
      started_at: new Date("2026-12-05T10:00:00.000Z"),
      completed_at: new Date("2026-12-05T10:00:02.000Z"),
      duration_ms: 2000,
      records_processed: 105420,
      error_message: null,
    };
    mockLogModel.findOne.mockReturnValueOnce({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(mongoDoc),
    });

    const promise = service.triggerRun("manual", "all", {
      offline: true,
      limit: 50,
    });

    // Lock must be active while child is running
    expect(service.getStatus().isRunning).toBe(true);
    await expect(service.triggerRun("manual", "gold")).rejects.toThrow(
      ConflictException,
    );

    child.stdout.emit(
      "data",
      Buffer.from(`[MercatoIQ Pipeline] Run ${runId} started (trigger=manual)\n`),
    );
    child.emitClose(0);

    const result = await promise;
    const expectedScript = path.resolve(
      process.cwd(),
      "../pipeline/run_pipeline.py",
    );

    expect(mockedSpawn).toHaveBeenCalledTimes(1);
    expect(mockedSpawn).toHaveBeenCalledWith(
      "python3",
      [expectedScript, "--trigger", "manual", "--layer", "all", "--offline", "--limit", "50"],
      expect.objectContaining({
        cwd: path.dirname(expectedScript),
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      }),
    );
    expect(result.status).toBe("success");
    expect(result.runId).toBe(runId);
    expect(result.recordsProcessed).toBe(105420);
    expect(mockCacheService.invalidateDomainCaches).toHaveBeenCalledWith("all");
    expect(service.getStatus().isRunning).toBe(false);
  });

  it("purges only ANALYTICS cache prefix after a successful gold-only run", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValueOnce(child);

    const promise = service.triggerRun("crud", "gold");
    child.emitClose(0);

    const result = await promise;
    expect(result.status).toBe("success");
    expect(mockCacheService.invalidatePattern).toHaveBeenCalledWith(
      CACHE_PREFIXES.ANALYTICS,
    );
    expect(mockCacheService.invalidateDomainCaches).not.toHaveBeenCalled();
  });

  it("records a fallback failed log and releases lock when spawn emits ENOENT error", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValueOnce(child);

    const promise = service.triggerRun("manual", "silver");
    child.emit("error", new Error("spawn python3 ENOENT"));

    const result = await promise;

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("spawn python3 ENOENT");
    expect(mockLogModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger_type: "manual",
        layer: "silver",
        status: "failed",
      }),
    );
    expect(mockCacheService.invalidateDomainCaches).not.toHaveBeenCalled();
    expect(service.getStatus().isRunning).toBe(false);
  });

  it("updates a stuck running log to failed when Python exits non-zero abruptly", async () => {
    const runId = "550e8400-e29b-41d4-a716-446655440001";
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValueOnce(child);

    mockLogModel.findOne.mockReturnValueOnce({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({
        run_id: runId,
        trigger_type: "manual",
        layer: "all",
        status: "running",
        started_at: new Date(),
        duration_ms: 0,
        records_processed: 0,
        error_message: null,
      }),
    });
    mockLogModel.findOneAndUpdate.mockReturnValueOnce({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({
        run_id: runId,
        trigger_type: "manual",
        layer: "all",
        status: "failed",
        started_at: new Date(),
        completed_at: new Date(),
        duration_ms: 120,
        records_processed: 0,
        error_message: "Traceback: boom",
      }),
    });

    const promise = service.triggerRun("manual", "all");
    child.stdout.emit(
      "data",
      Buffer.from(`[MercatoIQ Pipeline] Run ${runId} started\n`),
    );
    child.stderr.emit("data", Buffer.from("Traceback: boom\n"));
    child.emitClose(1);

    const result = await promise;
    expect(result.status).toBe("failed");
    expect(mockLogModel.findOneAndUpdate).toHaveBeenCalledWith(
      { run_id: runId },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "failed",
          error_message: "Traceback: boom",
        }),
      }),
      { new: true },
    );
  });

  it("escalates from SIGTERM to SIGKILL when a timed-out child ignores SIGTERM", async () => {
    jest.useFakeTimers();
    try {
      configValues.PIPELINE_TIMEOUT_MS = "1000";
      const child = new FakeChildProcess();
      mockedSpawn.mockReturnValueOnce(child);

      const promise = service.triggerRun("cron", "all");

      jest.advanceTimersByTime(1000);
      expect(child.kill).toHaveBeenCalledWith("SIGTERM");
      expect(child.killed).toBe(true);

      // Even though child.killed is true, child has not exited (exitCode/signalCode === null)
      jest.advanceTimersByTime(5000);
      expect(child.kill).toHaveBeenCalledWith("SIGKILL");

      child.emitClose(null, "SIGKILL");
      const result = await promise;
      expect(result.status).toBe("failed");
      expect(result.errorMessage).toContain("timed out");
    } finally {
      jest.useRealTimers();
    }
  });

  it("startRunAsync locks immediately and rejects overlapping triggers with 409", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValueOnce(child);

    const accepted = service.startRunAsync("manual", "gold");
    expect(accepted.status).toBe("accepted");
    expect(accepted.trigger).toBe("manual");
    expect(accepted.layer).toBe("gold");
    expect(service.getStatus().isRunning).toBe(true);

    expect(() => service.startRunAsync("manual", "all")).toThrow(
      ConflictException,
    );

    child.emitClose(0);
    await new Promise((resolve) => setImmediate(resolve));
    expect(service.getStatus().isRunning).toBe(false);
  });

  it("handles scheduled cron runs and skips cleanly when disabled or busy", async () => {
    configValues.PIPELINE_CRON_ENABLED = "false";
    await service.handleScheduledPipelineRun();
    expect(mockedSpawn).not.toHaveBeenCalled();

    configValues.PIPELINE_CRON_ENABLED = "true";
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValueOnce(child);

    const active = service.triggerRun("manual", "gold");
    await expect(service.handleScheduledPipelineRun()).resolves.toBeUndefined();
    expect(mockedSpawn).toHaveBeenCalledTimes(1);

    child.emitClose(0);
    await active;
  });

  it("coalesces overlapping CRUD Gold refreshes into one follow-up run", async () => {
    const firstChild = new FakeChildProcess();
    const secondChild = new FakeChildProcess();
    mockedSpawn
      .mockReturnValueOnce(firstChild)
      .mockReturnValueOnce(secondChild);

    service.triggerCrudGoldRefresh();
    expect(mockedSpawn).toHaveBeenCalledTimes(1);

    // Two mutations while first run is active -> should queue only 1 follow-up
    service.triggerCrudGoldRefresh();
    service.triggerCrudGoldRefresh();
    expect(mockedSpawn).toHaveBeenCalledTimes(1);

    firstChild.emitClose(0);
    // Let finally + setImmediate trigger the queued follow-up
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockedSpawn).toHaveBeenCalledTimes(2);

    secondChild.emitClose(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(service.getStatus().isRunning).toBe(false);
  });

  it("terminates active child process on module destroy", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValueOnce(child);

    const promise = service.triggerRun("manual", "all");
    service.onModuleDestroy();
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    child.emitClose(null, "SIGTERM");
    await promise;
  });
});
