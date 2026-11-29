import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { Request, Response } from "express";
import { STATUS_CODES } from "http";

export interface StructuredErrorResponse {
  statusCode: number;
  error: string;
  message: string | string[];
  path: string;
  timestamp: string;
}

interface NormalizedError {
  statusCode: number;
  error: string;
  message: string | string[];
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();

    if (response?.headersSent) {
      return;
    }

    const path = this.extractSafePath(request);
    const method = request?.method || "UNKNOWN";
    const normalized = this.normalizeException(exception);

    this.logException(method, path, normalized, exception);

    const payload: StructuredErrorResponse = {
      statusCode: normalized.statusCode,
      error: normalized.error,
      message: normalized.message,
      path,
      timestamp: new Date().toISOString(),
    };

    const { httpAdapter } = this.httpAdapterHost;
    httpAdapter.reply(response, payload, normalized.statusCode);
  }

  private normalizeException(exception: unknown): NormalizedError {
    if (exception instanceof HttpException) {
      return this.normalizeHttpException(exception);
    }

    if (this.isMalformedJsonError(exception)) {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        error: "Bad Request",
        message: "Malformed JSON payload",
      };
    }

    const dbError = this.normalizeDatabaseError(exception);
    if (dbError) {
      return dbError;
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: "Internal Server Error",
      message: "Internal server error",
    };
  }

  private normalizeHttpException(exception: HttpException): NormalizedError {
    const statusCode = exception.getStatus();
    const defaultReason = STATUS_CODES[statusCode] || "Error";

    // Never expose internal messages on 5xx responses
    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      return {
        statusCode,
        error: defaultReason,
        message:
          statusCode === HttpStatus.INTERNAL_SERVER_ERROR
            ? "Internal server error"
            : defaultReason,
      };
    }

    const response = exception.getResponse();

    if (typeof response === "string") {
      return {
        statusCode,
        error: defaultReason,
        message: response.trim() || defaultReason,
      };
    }

    if (typeof response === "object" && response !== null) {
      const body = response as Record<string, unknown>;
      const error =
        typeof body.error === "string" && body.error.trim().length > 0
          ? body.error
          : defaultReason;

      let message: string | string[] = defaultReason;
      if (Array.isArray(body.message)) {
        const cleaned = body.message
          .map((item) => String(item).trim())
          .filter((item) => item.length > 0);
        message = cleaned.length > 0 ? cleaned : defaultReason;
      } else if (
        typeof body.message === "string" &&
        body.message.trim().length > 0
      ) {
        message = body.message;
      }

      return { statusCode, error, message };
    }

    return {
      statusCode,
      error: defaultReason,
      message: defaultReason,
    };
  }

  private isMalformedJsonError(exception: unknown): boolean {
    if (!(exception instanceof SyntaxError)) {
      return false;
    }
    const candidate = exception as SyntaxError & {
      status?: number;
      statusCode?: number;
      type?: string;
    };
    return (
      candidate.type === "entity.parse.failed" ||
      candidate.status === HttpStatus.BAD_REQUEST ||
      candidate.statusCode === HttpStatus.BAD_REQUEST
    );
  }

  private normalizeDatabaseError(exception: unknown): NormalizedError | null {
    if (typeof exception !== "object" || exception === null) {
      return null;
    }

    const candidate = exception as { name?: string; code?: number };

    if (candidate.name === "CastError") {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        error: "Bad Request",
        message: "Invalid resource identifier",
      };
    }

    if (candidate.name === "ValidationError") {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        error: "Bad Request",
        message: "Validation failed",
      };
    }

    if (candidate.code === 11000) {
      return {
        statusCode: HttpStatus.CONFLICT,
        error: "Conflict",
        message: "Resource already exists",
      };
    }

    return null;
  }

  private extractSafePath(request?: Request): string {
    const rawPath = request?.path || request?.originalUrl || request?.url || "/";
    return rawPath.split("?")[0] || "/";
  }

  private logException(
    method: string,
    path: string,
    normalized: NormalizedError,
    exception: unknown,
  ): void {
    if (normalized.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const trace =
        exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(
        `${method} ${path} -> ${normalized.statusCode} ${normalized.error}`,
        trace,
      );
      return;
    }

    this.logger.warn(
      `${method} ${path} -> ${normalized.statusCode} ${normalized.error}`,
    );
  }
}
