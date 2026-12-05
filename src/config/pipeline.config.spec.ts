import { ConfigService } from "@nestjs/config";
import * as path from "path";
import {
  DEFAULT_PIPELINE_SCRIPT_PATH,
  DEFAULT_PIPELINE_TIMEOUT_MS,
  DEFAULT_PYTHON_BIN,
  getPipelineConfig,
} from "./pipeline.config";

describe("pipeline.config", () => {
  const buildConfigService = (values: Record<string, string | undefined>) =>
    ({
      get: jest.fn((key: string) => values[key]),
    }) as unknown as ConfigService;

  it("returns safe defaults when env vars are omitted", () => {
    const cfg = getPipelineConfig(buildConfigService({}));

    expect(cfg.pythonBin).toBe(DEFAULT_PYTHON_BIN);
    expect(cfg.scriptPath).toBe(
      path.resolve(process.cwd(), DEFAULT_PIPELINE_SCRIPT_PATH),
    );
    expect(cfg.timeoutMs).toBe(DEFAULT_PIPELINE_TIMEOUT_MS);
    expect(cfg.offlineDefault).toBe(false);
    expect(cfg.cronEnabled).toBe(true);
  });

  it("parses custom env values and trims whitespace", () => {
    const cfg = getPipelineConfig(
      buildConfigService({
        PYTHON_BIN: "  python  ",
        PIPELINE_SCRIPT_PATH: "  ./custom/run.py  ",
        PIPELINE_TIMEOUT_MS: "45000",
        PIPELINE_OFFLINE: "TRUE",
        PIPELINE_CRON_ENABLED: "false",
      }),
    );

    expect(cfg.pythonBin).toBe("python");
    expect(cfg.scriptPath).toBe(path.resolve(process.cwd(), "./custom/run.py"));
    expect(cfg.timeoutMs).toBe(45_000);
    expect(cfg.offlineDefault).toBe(true);
    expect(cfg.cronEnabled).toBe(false);
  });

  it("falls back to default timeout on invalid or non-positive values", () => {
    expect(
      getPipelineConfig(buildConfigService({ PIPELINE_TIMEOUT_MS: "0" }))
        .timeoutMs,
    ).toBe(DEFAULT_PIPELINE_TIMEOUT_MS);
    expect(
      getPipelineConfig(buildConfigService({ PIPELINE_TIMEOUT_MS: "-500" }))
        .timeoutMs,
    ).toBe(DEFAULT_PIPELINE_TIMEOUT_MS);
    expect(
      getPipelineConfig(buildConfigService({ PIPELINE_TIMEOUT_MS: "abc" }))
        .timeoutMs,
    ).toBe(DEFAULT_PIPELINE_TIMEOUT_MS);
  });
});
