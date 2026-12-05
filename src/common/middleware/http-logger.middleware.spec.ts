import { Logger } from "@nestjs/common";
import { EventEmitter } from "events";
import type { NextFunction, Request, Response } from "express";
import { HttpLoggerMiddleware } from "./http-logger.middleware";

describe("HttpLoggerMiddleware", () => {
  let middleware: HttpLoggerMiddleware;
  let next: jest.Mock;
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  function buildResponse(statusCode: number) {
    return Object.assign(new EventEmitter(), { statusCode }) as unknown as Response &
      EventEmitter;
  }

  function run(url: string, statusCode: number, method = "GET") {
    const req = { method, originalUrl: url } as Request;
    const res = buildResponse(statusCode);
    middleware.use(req, res, next as unknown as NextFunction);
    return res;
  }

  beforeEach(() => {
    middleware = new HttpLoggerMiddleware();
    next = jest.fn();
    logSpy = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    errorSpy = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("calls next() right away and logs only when the response finishes", () => {
    const res = run("/api/v1/players", 200);

    expect(next).toHaveBeenCalledTimes(1);
    expect(logSpy).not.toHaveBeenCalled();

    res.emit("finish");

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0][0]).toMatch(/^GET \/api\/v1\/players 200 - \d+ms$/);
  });

  it("does not log the query string", () => {
    run("/api/v1/players?search=messi&token=abc", 200).emit("finish");

    expect(logSpy.mock.calls[0][0]).toMatch(/^GET \/api\/v1\/players 200/);
    expect(logSpy.mock.calls[0][0]).not.toContain("token");
  });

  it("uses warn for 4xx and error for 5xx", () => {
    run("/api/v1/players/999", 404).emit("finish");
    run("/api/v1/players", 500, "POST").emit("finish");

    expect(warnSpy.mock.calls[0][0]).toMatch(/^GET \/api\/v1\/players\/999 404 - \d+ms$/);
    expect(errorSpy.mock.calls[0][0]).toMatch(/^POST \/api\/v1\/players 500 - \d+ms$/);
  });

  it("removes line breaks to prevent log injection", () => {
    run("/api/v1/players\r\nFAKE LOG LINE", 200).emit("finish");

    expect(logSpy.mock.calls[0][0]).not.toMatch(/[\r\n]/);
  });
});
