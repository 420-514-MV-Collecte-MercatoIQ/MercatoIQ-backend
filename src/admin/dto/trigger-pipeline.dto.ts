import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional } from "class-validator";
import {
  PIPELINE_LAYERS,
  type PipelineLayer,
} from "../../pipeline/pipeline.types";

export class TriggerPipelineDto {
  @ApiPropertyOptional({
    enum: PIPELINE_LAYERS,
    default: "all",
    example: "all",
    description:
      "Couche(s) médaillon à exécuter (all, bronze, silver, gold). Par défaut : all.",
  })
  @IsOptional()
  @IsIn(PIPELINE_LAYERS)
  layer?: PipelineLayer = "all";

  @ApiPropertyOptional({
    example: false,
    description:
      "Force le mode hors-ligne (--offline) pour lire uniquement pipeline/backup_data/ sans téléchargement CDN.",
  })
  @IsOptional()
  @IsBoolean()
  offline?: boolean;
}

export class TriggerPipelineResponseDto {
  @ApiProperty({ example: "accepted", description: "Statut de prise en charge" })
  status: "accepted";

  @ApiProperty({ example: "manual", description: "Origine du déclenchement" })
  trigger: "manual";

  @ApiProperty({
    enum: PIPELINE_LAYERS,
    example: "all",
    description: "Couche(s) médaillon lancée(s)",
  })
  layer: PipelineLayer;

  @ApiProperty({
    example: "2026-11-29T19:45:00.000Z",
    description: "Horodatage ISO-8601 de démarrage",
  })
  started_at: string;

  @ApiProperty({
    example: "Pipeline run started in background (trigger=manual, layer=all)",
    description: "Message de confirmation",
  })
  message: string;
}
