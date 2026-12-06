import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { configureApp } from "./app.setup";
import { SWAGGER_DOCS_PREFIX } from "./config/security.config";

async function bootstrap() {
  const logger = new Logger("Bootstrap");
  const app = await NestFactory.create(AppModule);

  const { apiPrefix, port } = configureApp(app);
  const configService = app.get(ConfigService);
  const publicApiUrl = configService
    .get<string>("PUBLIC_API_URL")
    ?.trim()
    .replace(/\/+$/, "");

  const swaggerBuilder = new DocumentBuilder()
    .setTitle("MercatoIQ API")
    .setDescription(
      "API REST d’intelligence sportive et financière du football européen (Architecture Médaillon Bronze -> Silver -> Gold). Protégée par JWT Bearer Auth, RBAC (user / admin) et validation DTO stricte.",
    )
    .setVersion("1.0")
    .addServer("/", "Current Host");

  if (publicApiUrl) {
    swaggerBuilder.addServer(publicApiUrl, "Production API");
  }

  const swaggerConfig = swaggerBuilder
    .addBearerAuth({
      type: "http",
      scheme: "bearer",
      bearerFormat: "JWT",
      description:
        "Saisir le jeton JWT retourné par POST /api/v1/auth/login ou POST /api/v1/auth/register",
    })
    .addTag("Health", "État de santé de l’API (Public)")
    .addTag("Auth", "Authentification JWT & RBAC (user / admin)")
    .addTag("Players", "CRUD & recherche de joueurs (Silver)")
    .addTag("Transfers", "CRUD & historique des transferts (Silver)")
    .addTag("Analytics (Gold)", "Agrégations analytiques & Modèle ML U23")
    .addTag(
      "Clubs & Competitions",
      "Référentiel des clubs et compétitions (Bronze)",
    )
    .addTag(
      "Admin & Pipeline",
      "Orchestration du pipeline Python & métriques opérationnelles",
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(SWAGGER_DOCS_PREFIX, app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      filter: true,
      displayRequestDuration: true,
      docExpansion: "list",
    },
  });

  await app.listen(port, "0.0.0.0");
  const baseUrl = publicApiUrl || `http://localhost:${port}`;
  logger.log(`MercatoIQ API active sur ${baseUrl}/${apiPrefix}`);
  logger.log(
    `Documentation Swagger disponible sur ${baseUrl}/${SWAGGER_DOCS_PREFIX}`,
  );
}

bootstrap();
