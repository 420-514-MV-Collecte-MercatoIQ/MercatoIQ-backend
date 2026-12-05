import type { PipelineLog } from "./schemas/pipeline-log.schema";

export const PIPELINE_TRIGGERS = ["cron", "manual", "crud"] as const;
export type PipelineTrigger = (typeof PIPELINE_TRIGGERS)[number];

export const PIPELINE_LAYERS = ["all", "bronze", "silver", "gold"] as const;
export type PipelineLayer = (typeof PIPELINE_LAYERS)[number];

export const PIPELINE_STATUSES = ["running", "success", "failed"] as const;
export type PipelineRunStatus = (typeof PIPELINE_STATUSES)[number];

export interface PipelineTriggerOptions {
  offline?: boolean;
  limit?: number;
}

export interface ActivePipelineRun {
  trigger: PipelineTrigger;
  layer: PipelineLayer;
  startedAt: Date;
  pid?: number;
}

export interface PipelineStatus {
  isRunning: boolean;
  activeRun: ActivePipelineRun | null;
}

export interface PipelineAcceptedResult {
  status: "accepted";
  trigger: PipelineTrigger;
  layer: PipelineLayer;
  startedAt: Date;
  message: string;
}

export interface PipelineRunResult {
  runId: string | null;
  trigger: PipelineTrigger;
  layer: PipelineLayer;
  status: "success" | "failed";
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  durationMs: number;
  recordsProcessed: number;
  startedAt: Date;
  completedAt: Date;
  errorMessage: string | null;
  log: PipelineLog | null;
}
