import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { AllExceptionsFilter } from "./all-exceptions.filter";

describe("AllExceptionsFilter", () => {
  let reply: jest.Mock;
  let filter: AllExceptionsFilter;
  let response: { headersSent: boolean };

  function buildHost(request: Record<string, unknown>): ArgumentsHost {
    return {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;
  }

  const request = { method: "GET", path: "/api/v1/players/7" };

  beforeEach(() => {
    reply = jest.fn();
    response = { headersSent: false };
    filter = new AllExceptionsFilter({
      httpAdapter: { reply },
    } as unknown as HttpAdapterHost);
    jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("formats a 404 HttpException with statusCode, error, message, path and timestamp", () => {
    filter.catch(new NotFoundException("Player #7 not found"), buildHost(request));

    expect(reply).toHaveBeenCalledWith(
      response,
      {
        statusCode: 404,
        error: "Not Found",
        message: "Player #7 not found",
        path: "/api/v1/players/7",
        timestamp: expect.any(String),
      },
      404,
    );
    const payload = reply.mock.calls[0][1];
    expect(new Date(payload.timestamp).toISOString()).toBe(payload.timestamp);
  });

  it("keeps the ValidationPipe message array on a 400", () => {
    const exception = new BadRequestException([
      "email must be an email",
      "password must be longer than or equal to 8 characters",
    ]);

    filter.catch(exception, buildHost(request));

    const [, payload, status] = reply.mock.calls[0];
    expect(status).toBe(400);
    expect(payload.error).toBe("Bad Request");
    expect(payload.message).toEqual([
      "email must be an email",
      "password must be longer than or equal to 8 characters",
    ]);
  });

  it("formats a 401 Unauthorized", () => {
    filter.catch(new UnauthorizedException("Invalid Credentials"), buildHost(request));

    const [, payload, status] = reply.mock.calls[0];
    expect(status).toBe(401);
    expect(payload).toMatchObject({ error: "Unauthorized", message: "Invalid Credentials" });
  });

  it("turns an unexpected error into a 500 without leaking its message or stack", () => {
    const secret = "connection failed for mongodb://admin:secret@db";

    filter.catch(new Error(secret), buildHost(request));

    const [, payload, status] = reply.mock.calls[0];
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(payload).toMatchObject({
      statusCode: 500,
      error: "Internal Server Error",
      message: "Internal server error",
    });
    expect(JSON.stringify(payload)).not.toContain("secret");
    expect(payload).not.toHaveProperty("stack");
  });

  it("hides the internal message of a 5xx HttpException", () => {
    filter.catch(
      new HttpException("Redis pool exhausted", HttpStatus.SERVICE_UNAVAILABLE),
      buildHost(request),
    );

    const [, payload, status] = reply.mock.calls[0];
    expect(status).toBe(503);
    expect(payload.message).toBe("Service Unavailable");
  });

  it("maps a MongoDB duplicate key error (code 11000) to 409", () => {
    filter.catch({ code: 11000 }, buildHost(request));

    const [, payload, status] = reply.mock.calls[0];
    expect(status).toBe(409);
    expect(payload.error).toBe("Conflict");
  });

  it("removes the query string from the reported path", () => {
    filter.catch(
      new NotFoundException(),
      buildHost({ method: "GET", originalUrl: "/api/v1/players?token=abc" }),
    );

    expect(reply.mock.calls[0][1].path).toBe("/api/v1/players");
  });

  it("does nothing when the response was already sent", () => {
    response.headersSent = true;

    filter.catch(new NotFoundException(), buildHost(request));

    expect(reply).not.toHaveBeenCalled();
  });
});
