import { GUARDS_METADATA } from "@nestjs/common/constants";
import { Test, TestingModule } from "@nestjs/testing";
import { ROLES_KEY } from "../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { PipelineService } from "../pipeline/pipeline.service";
import { AdminController } from "./admin.controller";
import { AdminService } from "./admin.service";

describe("AdminController", () => {
  let controller: AdminController;
  let pipelineService: { startRunAsync: jest.Mock };
  let adminService: { getMetrics: jest.Mock };

  beforeEach(async () => {
    pipelineService = {
      startRunAsync: jest.fn(),
    };
    adminService = {
      getMetrics: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: PipelineService, useValue: pipelineService },
        { provide: AdminService, useValue: adminService },
      ],
    }).compile();

    controller = module.get<AdminController>(AdminController);
  });

  it("enforces JwtAuthGuard, RolesGuard, and @Roles('admin') metadata", () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController);
    const roles = Reflect.getMetadata(ROLES_KEY, AdminController);

    expect(guards).toEqual([JwtAuthGuard, RolesGuard]);
    expect(roles).toEqual(["admin"]);
  });

  it("triggers manual pipeline run with defaults when body is omitted", () => {
    const startedAt = new Date("2026-12-05T15:00:00.000Z");
    pipelineService.startRunAsync.mockReturnValue({
      status: "accepted",
      trigger: "manual",
      layer: "all",
      startedAt,
      message: "Pipeline run started in background (trigger=manual, layer=all)",
    });

    const result = controller.triggerPipeline(undefined);

    expect(pipelineService.startRunAsync).toHaveBeenCalledWith("manual", "all", {
      offline: undefined,
    });
    expect(result).toEqual({
      status: "accepted",
      trigger: "manual",
      layer: "all",
      started_at: startedAt.toISOString(),
      message: "Pipeline run started in background (trigger=manual, layer=all)",
    });
  });

  it("passes custom layer and offline flags to PipelineService.startRunAsync", () => {
    const startedAt = new Date("2026-12-05T15:05:00.000Z");
    pipelineService.startRunAsync.mockReturnValue({
      status: "accepted",
      trigger: "manual",
      layer: "gold",
      startedAt,
      message: "Pipeline run started in background (trigger=manual, layer=gold)",
    });

    const result = controller.triggerPipeline({ layer: "gold", offline: true });

    expect(pipelineService.startRunAsync).toHaveBeenCalledWith(
      "manual",
      "gold",
      { offline: true },
    );
    expect(result.layer).toBe("gold");
  });

  it("delegates GET /admin/metrics with optional limit to AdminService", async () => {
    const mockMetrics = {
      counts: { bronze: 100, silver: 50, gold: 10 },
      isRunning: false,
    };
    adminService.getMetrics.mockResolvedValue(mockMetrics);

    const res = await controller.getMetrics({ limit: 10 });
    expect(adminService.getMetrics).toHaveBeenCalledWith(10);
    expect(res).toEqual(mockMetrics);
  });
});
