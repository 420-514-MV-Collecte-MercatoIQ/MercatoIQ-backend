import { ValidationPipeOptions } from "@nestjs/common";
import { CorsOptions } from "@nestjs/common/interfaces/external/cors-options.interface";
import { ConfigService } from "@nestjs/config";
import { ThrottlerModuleOptions } from "@nestjs/throttler";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import helmet, { type HelmetOptions } from "helmet";

export const DEFAULT_CORS_ORIGIN = "http://localhost:5173";
export const DEFAULT_THROTTLE_TTL_MS = 60_000;
export const DEFAULT_THROTTLE_LIMIT = 100;
export const AUTH_THROTTLE_TTL_MS = 60_000;
export const AUTH_THROTTLE_LIMIT = 10;
export const AUTH_THROTTLE_OPTIONS = {
  default: {
    ttl: AUTH_THROTTLE_TTL_MS,
    limit: AUTH_THROTTLE_LIMIT,
  },
} as const;
export const DEFAULT_API_PREFIX = "api/v1";
export const DEFAULT_PORT = 3000;
export const SWAGGER_DOCS_PREFIX = "api/docs";
export const SWAGGER_DOCS_PATH = `/${SWAGGER_DOCS_PREFIX}`;

export const parsePositiveInt = (
  rawValue: string | number | undefined,
  fallback: number,
): number => {
  const parsed = Number(rawValue);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const parseTrustProxy = (
  rawValue?: string | number | boolean,
): number | boolean => {
  if (rawValue === undefined || rawValue === null || rawValue === false) {
    return false;
  }
  if (rawValue === true) {
    return true;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (!normalized || normalized === "false" || normalized === "0") {
    return false;
  }
  if (normalized === "true") {
    return true;
  }
  const hops = Number(normalized);
  return Number.isInteger(hops) && hops > 0 ? hops : false;
};

export const parseCorsOrigins = (rawOrigin?: string): string[] => {
  const origins = (rawOrigin ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (origins.includes("*")) {
    throw new Error(
      "CORS_ORIGIN cannot contain wildcard '*' when credentials are enabled.",
    );
  }

  return origins.length > 0 ? origins : [DEFAULT_CORS_ORIGIN];
};

export const getCorsOptions = (configService: ConfigService): CorsOptions => ({
  origin: parseCorsOrigins(configService.get<string>("CORS_ORIGIN")),
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
});

export const getValidationPipeOptions = (): ValidationPipeOptions => ({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

export const getThrottlerConfig = (
  configService: ConfigService,
): ThrottlerModuleOptions => ({
  throttlers: [
    {
      name: "default",
      ttl: parsePositiveInt(
        configService.get<string | number>("THROTTLE_TTL"),
        DEFAULT_THROTTLE_TTL_MS,
      ),
      limit: parsePositiveInt(
        configService.get<string | number>("THROTTLE_LIMIT"),
        DEFAULT_THROTTLE_LIMIT,
      ),
    },
  ],
});

export const isSwaggerDocsPath = (path: string): boolean =>
  path === SWAGGER_DOCS_PATH || path.startsWith(`${SWAGGER_DOCS_PATH}/`);

export const getApiHelmetOptions = (): HelmetOptions => ({
  frameguard: { action: "deny" },
});

export const getSwaggerHelmetOptions = (): HelmetOptions => ({
  frameguard: { action: "deny" },
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "script-src": ["'self'", "'unsafe-inline'"],
      "style-src": ["'self'", "https:", "'unsafe-inline'"],
      "img-src": ["'self'", "data:", "https:"],
      "upgrade-insecure-requests": null,
    },
  },
});

export const createHelmetMiddleware = (): RequestHandler => {
  const apiHelmet = helmet(getApiHelmetOptions());
  const swaggerHelmet = helmet(getSwaggerHelmetOptions());

  return (req: Request, res: Response, next: NextFunction) => {
    const requestPath = req.path || (req.url ?? "").split("?")[0];
    const handler = isSwaggerDocsPath(requestPath) ? swaggerHelmet : apiHelmet;
    return handler(req, res, next);
  };
};
