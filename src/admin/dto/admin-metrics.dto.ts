import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsOptional, Max, Min } from "class-validator";
import { PipelineLog } from "../../pipeline/schemas/pipeline-log.schema";

export class AdminMetricsQueryDto {
  @ApiPropertyOptional({
    description:
      "Nombre maximal d’exécutions récentes du pipeline à retourner (1 à 100)",
    default: 20,
    example: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class MedallionLayerCountsDto {
  @ApiProperty({
    example: 105420,
    description: "Nombre total de documents dans la couche Bronze",
  })
  bronze: number;

  @ApiProperty({
    example: 98500,
    description: "Nombre total de documents dans la couche Silver",
  })
  silver: number;

  @ApiProperty({
    example: 1260,
    description: "Nombre total de documents dans la couche Gold",
  })
  gold: number;
}

export class MedallionCollectionBreakdownDto {
  @ApiProperty({
    type: Object,
    example: {
      bronze_competitions: 6,
      bronze_clubs: 120,
      bronze_players: 4500,
      bronze_games: 8200,
      bronze_appearances: 65000,
      bronze_game_events: 15000,
      bronze_player_valuations: 9594,
      bronze_transfers: 3000,
    },
    description: "Nombre de documents par collection Bronze",
  })
  bronze: Record<string, number>;

  @ApiProperty({
    type: Object,
    example: {
      silver_players: 4500,
      silver_appearances: 91000,
      silver_transfers: 3000,
    },
    description: "Nombre de documents par collection Silver",
  })
  silver: Record<string, number>;

  @ApiProperty({
    type: Object,
    example: {
      gold_club_transfer_roi: 420,
      gold_undervalued_scouting: 310,
      gold_ucl_vs_domestic: 280,
      gold_super_subs: 250,
    },
    description: "Nombre de documents par collection Gold",
  })
  gold: Record<string, number>;
}

export class TriggerOutcomeCountsDto {
  @ApiProperty({ example: 3, description: "Nombre d’exécutions réussies" })
  success: number;

  @ApiProperty({ example: 1, description: "Nombre d’exécutions échouées" })
  failed: number;
}

export class TriggerBreakdownDto {
  @ApiProperty({
    type: TriggerOutcomeCountsDto,
    description: "Bilan des exécutions planifiées (cron)",
  })
  cron: TriggerOutcomeCountsDto;

  @ApiProperty({
    type: TriggerOutcomeCountsDto,
    description: "Bilan des exécutions manuelles (manual)",
  })
  manual: TriggerOutcomeCountsDto;

  @ApiProperty({
    type: TriggerOutcomeCountsDto,
    description: "Bilan des rafraîchissements CRUD incrémentaux (crud)",
  })
  crud: TriggerOutcomeCountsDto;
}

export class RedisMetricsDto {
  @ApiProperty({
    example: true,
    description: "Indique si le serveur Redis est joignable",
  })
  connected: boolean;

  @ApiProperty({
    enum: ["connected", "disconnected"],
    example: "connected",
    description: "Statut de connexion Redis",
  })
  status: "connected" | "disconnected";

  @ApiProperty({ example: 42, description: "Nombre de cache hits en mémoire" })
  hits: number;

  @ApiProperty({ example: 8, description: "Nombre de cache misses en mémoire" })
  misses: number;

  @ApiProperty({
    example: 84,
    description: "Taux de succès du cache Redis en pourcentage",
  })
  hitRatePct: number;

  @ApiProperty({
    example: 14,
    description: "Nombre de clés actives sous le préfixe mercatoiq:*",
  })
  keyCount: number;

  @ApiProperty({
    example: 300,
    description: "Durée de vie (TTL) par défaut du cache en secondes",
  })
  ttlSeconds: number;
}

export class AdminMetricsResponseDto {
  @ApiProperty({
    type: MedallionLayerCountsDto,
    description: "Volumétrie agrégée par couche Médaillon (Bronze/Silver/Gold)",
  })
  counts: MedallionLayerCountsDto;

  @ApiProperty({
    type: MedallionCollectionBreakdownDto,
    description: "Volumétrie détaillée par collection MongoDB",
  })
  collections: MedallionCollectionBreakdownDto;

  @ApiProperty({
    example: 105420,
    description:
      "Total des observations uniques ingérées dans la couche Bronze (>100k cible)",
  })
  totalUniqueBronzeObservations: number;

  @ApiPropertyOptional({
    example: 84210,
    type: Number,
    nullable: true,
    description:
      "Durée (ms) de la dernière exécution terminée du pipeline, ou null si aucune",
  })
  lastRunDurationMs: number | null;

  @ApiProperty({
    example: 75,
    description:
      "Taux de réussite global (%) des exécutions terminées du pipeline",
  })
  successRatePct: number;

  @ApiProperty({
    example: false,
    description: "Indique si le pipeline Python est actuellement en cours",
  })
  isRunning: boolean;

  @ApiProperty({
    type: [PipelineLog],
    description: "Historique récent des exécutions issu de pipeline_logs",
  })
  recentRuns: PipelineLog[];

  @ApiProperty({
    type: TriggerBreakdownDto,
    description:
      "Répartition des exécutions réussies et échouées par type de déclencheur",
  })
  triggerBreakdown: TriggerBreakdownDto;

  @ApiProperty({
    type: RedisMetricsDto,
    description: "Statistiques opérationnelles du cache Redis",
  })
  redis: RedisMetricsDto;
}
