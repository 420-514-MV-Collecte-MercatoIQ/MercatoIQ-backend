import { Injectable, Logger, NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

@Injectable()
export class HttpLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger("HTTP");

  use(req: Request, res: Response, next: NextFunction): void {
    const startNs = process.hrtime.bigint();
    const method = this.sanitizeLogToken(req.method || "UNKNOWN");
    const route = this.extractSafeRoute(req);

    res.once("finish", () => {
      const durationMs = Math.max(
        0,
        Math.round(Number(process.hrtime.bigint() - startNs) / 1_000_000),
      );
      const statusCode = res.statusCode;
      const entry = `${method} ${route} ${statusCode} - ${durationMs}ms`;

      if (statusCode >= 500) {
        this.logger.error(entry);
      } else if (statusCode >= 400) {
        this.logger.warn(entry);
      } else {
        this.logger.log(entry);
      }
    });

    next();
  }

  private extractSafeRoute(req: Request): string {
    const rawUrl = req.originalUrl || req.url || "/";
    const pathWithoutQuery = rawUrl.split("?")[0] || "/";
    return this.sanitizeLogToken(pathWithoutQuery);
  }

  private sanitizeLogToken(value: string): string {
    return value.replace(/[\r\n]+/g, " ").trim();
  }
}
