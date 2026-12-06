import { ConfigService } from "@nestjs/config";
import * as fs from "fs";
import * as path from "path";

export const DEFAULT_PYTHON_BIN = "python3";
export const DOCKER_VENV_PYTHON = "/opt/venv/bin/python";
export const DEFAULT_PIPELINE_SCRIPT_PATH = "../pipeline/run_pipeline.py";
export const DEFAULT_PIPELINE_TIMEOUT_MS = 10 * 60 * 1000;

const GENERIC_PYTHON_BINS = new Set(["python", "python3"]);

export const resolvePythonBin = (
  rawBin?: string,
  fileExists: (targetPath: string) => boolean = fs.existsSync,
): string => {
  const candidate = rawBin?.trim() || DEFAULT_PYTHON_BIN;
  if (GENERIC_PYTHON_BINS.has(candidate) && fileExists(DOCKER_VENV_PYTHON)) {
    return DOCKER_VENV_PYTHON;
  }
  return candidate;
};

export interface PipelineConfig {
  pythonBin: string;
  scriptPath: string;
  timeoutMs: number;
  offlineDefault: boolean;
  cronEnabled: boolean;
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
  const rawCronEnabled = configService
    .get<string>("PIPELINE_CRON_ENABLED")
    ?.trim();

  return {
    pythonBin: resolvePythonBin(rawBin),
    scriptPath: path.resolve(process.cwd(), rawScriptPath),
    timeoutMs: parsePositiveInt(
      configService.get<string | number>("PIPELINE_TIMEOUT_MS"),
      DEFAULT_PIPELINE_TIMEOUT_MS,
    ),
    offlineDefault: rawOffline?.toLowerCase() === "true",
    cronEnabled: rawCronEnabled?.toLowerCase() !== "false",
  };
};
