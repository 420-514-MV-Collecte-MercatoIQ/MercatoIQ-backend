import { ConfigService } from "@nestjs/config";
import {
  DEFAULT_CORS_ORIGIN,
  DEFAULT_THROTTLE_LIMIT,
  DEFAULT_THROTTLE_TTL_MS,
  getApiHelmetOptions,
  getCorsOptions,
  getSwaggerHelmetOptions,
  getThrottlerConfig,
  getValidationPipeOptions,
  isSwaggerDocsPath,
  parseCorsOrigins,
  parsePositiveInt,
  parseTrustProxy,
} from "./security.config";

const createConfigService = (values: Record<string, unknown>) =>
  new ConfigService(values);

describe("security.config", () => {
  describe("parsePositiveInt", () => {
    it("parses valid positive integers from strings and numbers", () => {
      expect(parsePositiveInt("60000", 1000)).toBe(60000);
      expect(parsePositiveInt(42, 1000)).toBe(42);
    });

    it("falls back on undefined, zero, negative, non-integer, or invalid values", () => {
      expect(parsePositiveInt(undefined, 100)).toBe(100);
      expect(parsePositiveInt("0", 100)).toBe(100);
      expect(parsePositiveInt("-5", 100)).toBe(100);
      expect(parsePositiveInt("12.5", 100)).toBe(100);
      expect(parsePositiveInt("abc", 100)).toBe(100);
    });
  });

  describe("parseTrustProxy", () => {
    it("returns false when unset, blank, false, 0, or invalid", () => {
      expect(parseTrustProxy(undefined)).toBe(false);
      expect(parseTrustProxy(false)).toBe(false);
      expect(parseTrustProxy("")).toBe(false);
      expect(parseTrustProxy("false")).toBe(false);
      expect(parseTrustProxy("0")).toBe(false);
      expect(parseTrustProxy("-1")).toBe(false);
      expect(parseTrustProxy("invalid")).toBe(false);
    });

    it("parses boolean true and positive proxy hop counts", () => {
      expect(parseTrustProxy(true)).toBe(true);
      expect(parseTrustProxy("true")).toBe(true);
      expect(parseTrustProxy("1")).toBe(1);
      expect(parseTrustProxy(2)).toBe(2);
    });
  });

  describe("parseCorsOrigins", () => {
    it("falls back to the default origin when unset or blank", () => {
      expect(parseCorsOrigins(undefined)).toEqual([DEFAULT_CORS_ORIGIN]);
      expect(parseCorsOrigins("   ")).toEqual([DEFAULT_CORS_ORIGIN]);
    });

    it("parses and trims comma-separated origins", () => {
      expect(
        parseCorsOrigins(" http://localhost:5173 , https://mercatoiq.app , "),
      ).toEqual(["http://localhost:5173", "https://mercatoiq.app"]);
    });

    it("rejects wildcard '*' when credentials are enabled", () => {
      expect(() => parseCorsOrigins("*")).toThrow(
        "CORS_ORIGIN cannot contain wildcard '*'",
      );
      expect(() => parseCorsOrigins("http://localhost:5173, *")).toThrow(
        "CORS_ORIGIN cannot contain wildcard '*'",
      );
    });
  });

  describe("getCorsOptions", () => {
    it("returns hardened CORS options with parsed origins, methods, and headers", () => {
      const config = createConfigService({
        CORS_ORIGIN: "http://localhost:5173,https://app.mercatoiq.io",
      });

      expect(getCorsOptions(config)).toEqual({
        origin: ["http://localhost:5173", "https://app.mercatoiq.io"],
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
      });
    });
  });

  describe("getValidationPipeOptions", () => {
    it("enforces whitelist, forbidNonWhitelisted, and transform", () => {
      expect(getValidationPipeOptions()).toEqual({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });
    });
  });

  describe("getThrottlerConfig", () => {
    it("uses defaults when throttle env variables are missing or invalid", () => {
      const config = createConfigService({
        THROTTLE_TTL: "invalid",
        THROTTLE_LIMIT: "0",
      });

      expect(getThrottlerConfig(config)).toEqual({
        throttlers: [
          {
            name: "default",
            ttl: DEFAULT_THROTTLE_TTL_MS,
            limit: DEFAULT_THROTTLE_LIMIT,
          },
        ],
      });
    });

    it("reads custom THROTTLE_TTL and THROTTLE_LIMIT values", () => {
      const config = createConfigService({
        THROTTLE_TTL: "30000",
        THROTTLE_LIMIT: "50",
      });

      expect(getThrottlerConfig(config)).toEqual({
        throttlers: [
          {
            name: "default",
            ttl: 30000,
            limit: 50,
          },
        ],
      });
    });
  });

  describe("Helmet configuration", () => {
    it("matches only Swagger UI routes in isSwaggerDocsPath", () => {
      expect(isSwaggerDocsPath("/api/docs")).toBe(true);
      expect(isSwaggerDocsPath("/api/docs/")).toBe(true);
      expect(isSwaggerDocsPath("/api/docs/swagger-ui-bundle.js")).toBe(true);
      expect(isSwaggerDocsPath("/api/docs-json")).toBe(false);
      expect(isSwaggerDocsPath("/api/v1/health")).toBe(false);
      expect(isSwaggerDocsPath("/api/v1/players")).toBe(false);
    });

    it("denies framing on API routes while keeping strict Helmet defaults", () => {
      expect(getApiHelmetOptions()).toEqual({
        frameguard: { action: "deny" },
      });
    });

    it("configures Swagger-compatible CSP without upgrade-insecure-requests", () => {
      expect(getSwaggerHelmetOptions()).toEqual({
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
    });
  });
});
