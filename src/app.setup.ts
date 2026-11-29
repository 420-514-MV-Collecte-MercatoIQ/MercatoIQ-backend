import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  createHelmetMiddleware,
  DEFAULT_API_PREFIX,
  DEFAULT_PORT,
  getCorsOptions,
  getValidationPipeOptions,
  parsePositiveInt,
} from "./config/security.config";

export interface AppRuntimeConfig {
  apiPrefix: string;
  port: number;
}

export function configureApp(app: INestApplication): AppRuntimeConfig {
  const configService = app.get(ConfigService);

  const apiPrefix =
    configService.get<string>("API_PREFIX")?.trim() || DEFAULT_API_PREFIX;
  const port = parsePositiveInt(
    configService.get<string | number>("PORT"),
    DEFAULT_PORT,
  );

  app.use(createHelmetMiddleware());
  app.setGlobalPrefix(apiPrefix);
  app.enableCors(getCorsOptions(configService));
  app.useGlobalPipes(new ValidationPipe(getValidationPipeOptions()));

  return { apiPrefix, port };
}
