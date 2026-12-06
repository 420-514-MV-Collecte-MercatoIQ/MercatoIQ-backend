import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, RequestHandler, Response } from "express";
import { configureApp } from "./app.setup";

const runMiddleware = (middleware: RequestHandler, path: string) => {
  const headers: Record<string, string | string[]> = {
    "x-powered-by": "Express",
  };

  const req = { path, url: path } as unknown as Request;
  const res = {
    setHeader: (name: string, value: string | string[]) => {
      headers[name.toLowerCase()] = value;
    },
    getHeader: (name: string) => headers[name.toLowerCase()],
    removeHeader: (name: string) => {
      delete headers[name.toLowerCase()];
    },
  } as unknown as Response;

  return new Promise<Record<string, string | string[]>>((resolve, reject) => {
    middleware(req, res, (err?: unknown) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(headers);
    });
  });
};

describe("configureApp", () => {
  it("applies Helmet before CORS, global prefix, and ValidationPipe from ConfigService", () => {
    const configService = new ConfigService({
      API_PREFIX: "api/v2",
      PORT: "4000",
      CORS_ORIGIN: "http://localhost:5173, https://mercatoiq.app",
    });

    const app = {
      get: jest.fn().mockReturnValue(configService),
      use: jest.fn(),
      setGlobalPrefix: jest.fn(),
      enableCors: jest.fn(),
      useGlobalPipes: jest.fn(),
    } as unknown as INestApplication;

    const runtime = configureApp(app);

    expect(runtime).toEqual({ apiPrefix: "api/v2", port: 4000 });
    expect(app.use).toHaveBeenCalledWith(expect.any(Function));
    expect(app.setGlobalPrefix).toHaveBeenCalledWith("api/v2");
    expect(app.enableCors).toHaveBeenCalledWith({
      origin: ["http://localhost:5173", "https://mercatoiq.app"],
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    });
    expect(app.useGlobalPipes).toHaveBeenCalledWith(expect.any(ValidationPipe));

    const useCallOrder = (app.use as jest.Mock).mock.invocationCallOrder[0];
    const corsCallOrder = (app.enableCors as jest.Mock).mock
      .invocationCallOrder[0];
    expect(useCallOrder).toBeLessThan(corsCallOrder);
  });

  it("falls back to default prefix and port when env values are blank or invalid", () => {
    const configService = new ConfigService({
      API_PREFIX: "   ",
      PORT: "not-a-port",
    });

    const app = {
      get: jest.fn().mockReturnValue(configService),
      use: jest.fn(),
      setGlobalPrefix: jest.fn(),
      enableCors: jest.fn(),
      useGlobalPipes: jest.fn(),
    } as unknown as INestApplication;

    const runtime = configureApp(app);

    expect(runtime).toEqual({ apiPrefix: "api/v1", port: 3000 });
    expect(app.setGlobalPrefix).toHaveBeenCalledWith("api/v1");
  });

  it("enables Express trust proxy when TRUST_PROXY is configured for reverse-proxy hosting", () => {
    const configService = new ConfigService({
      TRUST_PROXY: "1",
    });
    const setMock = jest.fn();

    const app = {
      get: jest.fn().mockReturnValue(configService),
      getHttpAdapter: jest.fn().mockReturnValue({
        getInstance: () => ({ set: setMock }),
      }),
      use: jest.fn(),
      setGlobalPrefix: jest.fn(),
      enableCors: jest.fn(),
      useGlobalPipes: jest.fn(),
    } as unknown as INestApplication;

    configureApp(app);

    expect(setMock).toHaveBeenCalledWith("trust proxy", 1);
  });

  it("does not enable Express trust proxy when TRUST_PROXY is omitted or false", () => {
    const configService = new ConfigService({
      TRUST_PROXY: "false",
    });
    const setMock = jest.fn();

    const app = {
      get: jest.fn().mockReturnValue(configService),
      getHttpAdapter: jest.fn().mockReturnValue({
        getInstance: () => ({ set: setMock }),
      }),
      use: jest.fn(),
      setGlobalPrefix: jest.fn(),
      enableCors: jest.fn(),
      useGlobalPipes: jest.fn(),
    } as unknown as INestApplication;

    configureApp(app);

    expect(setMock).not.toHaveBeenCalled();
  });

  describe("registered Helmet middleware behavior", () => {
    let helmetMiddleware: RequestHandler;

    beforeEach(() => {
      const configService = new ConfigService({});
      const app = {
        get: jest.fn().mockReturnValue(configService),
        use: jest.fn(),
        setGlobalPrefix: jest.fn(),
        enableCors: jest.fn(),
        useGlobalPipes: jest.fn(),
      } as unknown as INestApplication;

      configureApp(app);
      helmetMiddleware = (app.use as jest.Mock).mock.calls[0][0];
    });

    it("sets strict Helmet security headers and strips X-Powered-By on API routes", async () => {
      const headers = await runMiddleware(helmetMiddleware, "/api/v1/health");

      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["strict-transport-security"]).toContain(
        "max-age=31536000",
      );
      expect(headers["x-powered-by"]).toBeUndefined();
      expect(headers["content-security-policy"]).toContain(
        "default-src 'self'",
      );
      expect(headers["content-security-policy"]).toContain(
        "script-src 'self'",
      );
      expect(headers["content-security-policy"]).not.toContain(
        "script-src 'self' 'unsafe-inline'",
      );
      expect(headers["content-security-policy"]).toContain(
        "upgrade-insecure-requests",
      );
    });

    it("applies Swagger-compatible CSP on /api/docs while keeping other Helmet headers", async () => {
      const headers = await runMiddleware(helmetMiddleware, "/api/docs/");

      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["x-powered-by"]).toBeUndefined();
      expect(headers["content-security-policy"]).toContain(
        "default-src 'self'",
      );
      expect(headers["content-security-policy"]).toContain(
        "script-src 'self' 'unsafe-inline'",
      );
      expect(headers["content-security-policy"]).toContain(
        "img-src 'self' data: https:",
      );
      expect(headers["content-security-policy"]).not.toContain(
        "upgrade-insecure-requests",
      );
    });

    it("keeps strict API CSP on /api/docs-json", async () => {
      const headers = await runMiddleware(helmetMiddleware, "/api/docs-json");

      expect(headers["content-security-policy"]).toContain(
        "script-src 'self'",
      );
      expect(headers["content-security-policy"]).not.toContain(
        "script-src 'self' 'unsafe-inline'",
      );
    });
  });
});
