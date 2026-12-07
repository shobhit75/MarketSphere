import { randomUUID } from "node:crypto";
import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { sql, type Kysely } from "kysely";
import type { Database } from "../database/types.js";

export function createApp(db: Kysely<Database>) {
  const app = express();
  const allowedOrigins = (process.env.FRONTEND_ORIGIN ?? "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: allowedOrigins, credentials: true }));

  // Assign a request ID before body parsing so malformed JSON also gets a safe error response.
  app.use((req, res, next) => {
    const suppliedId = req.header("x-request-id");
    const requestId =
      suppliedId && /^[A-Za-z0-9._-]{1,100}$/.test(suppliedId) ? suppliedId : randomUUID();

    res.locals.requestId = requestId;
    res.setHeader("x-request-id", requestId);
    const startedAt = Date.now();

    res.on("finish", () => {
      console.log(
        JSON.stringify({
          level: "info",
          event: "http_request",
          requestId,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - startedAt,
        }),
      );
    });

    next();
  });

  app.use(express.json({ limit: "1mb" }));

  app.get("/api/v1/health/live", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "marketsphere-api",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/v1/health/ready", async (_req, res) => {
    try {
      await sql\`select 1\`.execute(db);
      res.status(200).json({
        status: "ok",
        service: "marketsphere-api",
        dependencies: { postgres: "ok" },
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: "not_ready",
        service: "marketsphere-api",
        dependencies: { postgres: "unavailable" },
        requestId: res.locals.requestId,
      });
    }
  });

  app.get("/api/v1", (_req, res) => {
    res.status(200).json({
      name: "MarketSphere API",
      version: "v1",
      status: "scaffold",
    });
  });

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "The requested resource was not found.",
        requestId: res.locals.requestId,
      },
    });
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const isInvalidJson = error instanceof SyntaxError && "body" in error;
    const statusCode = isInvalidJson ? 400 : 500;

    if (!isInvalidJson) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "request_failed",
          requestId: res.locals.requestId,
          errorName: error instanceof Error ? error.name : "UnknownError",
        }),
      );
    }

    res.status(statusCode).json({
      error: {
        code: isInvalidJson ? "INVALID_JSON" : "INTERNAL_SERVER_ERROR",
        message: isInvalidJson
          ? "Request body must contain valid JSON."
          : "An unexpected error occurred.",
        requestId: res.locals.requestId,
      },
    });
  };

  app.use(errorHandler);
  return app;
}
