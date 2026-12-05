import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Roles } from "../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { ErrorResponseDto } from "../common/dto/paginated-response.dto";
import { PipelineService } from "../pipeline/pipeline.service";
import { AdminService } from "./admin.service";
import {
  AdminMetricsQueryDto,
  AdminMetricsResponseDto,
} from "./dto/admin-metrics.dto";
import {
  TriggerPipelineDto,
  TriggerPipelineResponseDto,
} from "./dto/trigger-pipeline.dto";

@ApiTags("Admin & Pipeline")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("admin")
@ApiUnauthorizedResponse({
  description: "Jeton JWT manquant ou invalide",
  type: ErrorResponseDto,
})
@ApiForbiddenResponse({
  description: "Accès réservé aux administrateurs (rôle admin requis)",
  type: ErrorResponseDto,
})
@Controller("admin")
export class AdminController {
  constructor(
    private readonly pipelineService: PipelineService,
    private readonly adminService: AdminService,
  ) {}

  @Post("pipeline/trigger")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: "Déclenche manuellement le pipeline Python MercatoIQ (Admin)",
    description:
      "Lance /pipeline/run_pipeline.py en arrière-plan via child_process.spawn avec le déclencheur manual. Retourne 409 Conflict si une exécution est déjà en cours.",
  })
  @ApiAcceptedResponse({
    description: "Exécution du pipeline acceptée et démarrée en arrière-plan",
    type: TriggerPipelineResponseDto,
  })
  @ApiBadRequestResponse({
    description: "Paramètres de déclenchement invalides",
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: "Une exécution du pipeline est déjà en cours",
    type: ErrorResponseDto,
  })
  triggerPipeline(
    @Body() dto?: TriggerPipelineDto,
  ): TriggerPipelineResponseDto {
    const layer = dto?.layer ?? "all";
    const accepted = this.pipelineService.startRunAsync("manual", layer, {
      offline: dto?.offline,
    });

    return {
      status: accepted.status,
      trigger: "manual",
      layer: accepted.layer,
      started_at: accepted.startedAt.toISOString(),
      message: accepted.message,
    };
  }

  @Get("metrics")
  @ApiOperation({
    summary: "Métriques opérationnelles du pipeline et du cache (Admin)",
    description:
      "Retourne les volumes Bronze/Silver/Gold, totalUniqueBronzeObservations, la durée de la dernière exécution, le taux de succès, l’historique récent de pipeline_logs, la répartition par déclencheur (cron/manual/crud) et les statistiques Redis.",
  })
  @ApiOkResponse({
    description: "Métriques opérationnelles agrégées pour la console /admin",
    type: AdminMetricsResponseDto,
  })
  @ApiBadRequestResponse({
    description: "Paramètres de requête invalides",
    type: ErrorResponseDto,
  })
  getMetrics(
    @Query() query: AdminMetricsQueryDto,
  ): Promise<AdminMetricsResponseDto> {
    return this.adminService.getMetrics(query?.limit);
  }
}
