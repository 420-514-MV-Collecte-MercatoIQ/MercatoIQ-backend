import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { HydratedDocument } from "mongoose";
import {
  PIPELINE_LAYERS,
  PIPELINE_STATUSES,
  PIPELINE_TRIGGERS,
  type PipelineLayer,
  type PipelineRunStatus,
  type PipelineTrigger,
} from "../pipeline.types";

export type PipelineLogDocument = HydratedDocument<PipelineLog>;

// Operational schema mirroring documents written by /pipeline/run_pipeline.py
@Schema({
  collection: "pipeline_logs",
  timestamps: false,
  versionKey: false,
})
export class PipelineLog {
  @ApiProperty({
    example: "550e8400-e29b-41d4-a716-446655440000",
    description: "Identifiant UUID unique de l’exécution du pipeline",
  })
  @Prop({ required: true, unique: true })
  run_id: string;

  @ApiProperty({
    enum: PIPELINE_TRIGGERS,
    example: "manual",
    description: "Source du déclenchement du pipeline (cron, manual, crud)",
  })
  @Prop({ type: String, required: true, enum: PIPELINE_TRIGGERS })
  trigger_type: PipelineTrigger;

  @ApiProperty({
    enum: PIPELINE_LAYERS,
    example: "all",
    description: "Couche(s) médaillon exécutée(s) (all, bronze, silver, gold)",
  })
  @Prop({ type: String, required: true, enum: PIPELINE_LAYERS })
  layer: PipelineLayer;

  @ApiProperty({
    enum: PIPELINE_STATUSES,
    example: "success",
    description: "Statut de l’exécution (running, success, failed)",
  })
  @Prop({ type: String, required: true, enum: PIPELINE_STATUSES })
  status: PipelineRunStatus;

  @ApiProperty({
    example: "2026-11-29T18:15:00.000Z",
    description: "Horodatage UTC de début d’exécution",
  })
  @Prop({ required: true })
  started_at: Date;

  @ApiPropertyOptional({
    example: "2026-11-29T18:15:12.450Z",
    description: "Horodatage UTC de fin d’exécution",
  })
  @Prop()
  completed_at?: Date;

  @ApiProperty({
    example: 12450,
    description: "Durée d’exécution en millisecondes",
  })
  @Prop({ default: 0 })
  duration_ms: number;

  @ApiProperty({
    example: 105420,
    description: "Nombre total d’enregistrements traités",
  })
  @Prop({ default: 0 })
  records_processed: number;

  @ApiPropertyOptional({
    example: null,
    type: String,
    nullable: true,
    description: "Message d’erreur en cas d’échec, sinon null",
  })
  @Prop({ type: String, default: null })
  error_message: string | null;

  @ApiPropertyOptional({
    description: "Détails par couche/collection retournés par le pipeline Python",
    type: Object,
  })
  @Prop({ type: Object, default: {} })
  details?: Record<string, unknown>;
}

export const PipelineLogSchema = SchemaFactory.createForClass(PipelineLog);

// Indexes aligned with scripts/mongo-init.js for admin metrics queries
PipelineLogSchema.index({ started_at: -1 });
PipelineLogSchema.index({ status: 1, trigger_type: 1 });
