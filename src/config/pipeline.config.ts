import { ConfigService } from "@nestjs/config";
import * as path from "path";

export const DEFAULT_PYTHON_BIN = "python3";
export const DEFAULT_PIPELINE_SCRIPT_PATH = "../pipeline/run_pipeline.py";
export const DEFAULT_PIPELINE_TIMEOUT_MS = 10 * 60 * 1000;

export interface PipelineConfig {
  pythonBin: string;
  scriptPath: string;
  timeoutMs: number;
  offlineDefault: boolean;
}

const parsePositiveInt = (
  rawValue: string | number | undefined,
  fallback: number,
): number => {
  const parsed = Number(rawValue);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const getPipelineConfig = (
  configService: ConfigService,
): PipelineConfig => {
  const rawBin = configService.get<string>("PYTHON_BIN")?.trim();
  const rawScriptPath =
    configService.get<string>("PIPELINE_SCRIPT_PATH")?.trim() ||
    DEFAULT_PIPELINE_SCRIPT_PATH;
  const rawOffline = configService.get<string>("PIPELINE_OFFLINE")?.trim();

  return {
    pythonBin: rawBin || DEFAULT_PYTHON_BIN,
    scriptPath: path.resolve(process.cwd(), rawScriptPath),
    timeoutMs: parsePositiveInt(
      configService.get<string | number>("PIPELINE_TIMEOUT_MS"),
      DEFAULT_PIPELINE_TIMEOUT_MS,
    ),
    offlineDefault: rawOffline?.toLowerCase() === "true",
  };
};
