import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { ApiError } from "../lib/errors.js";

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Endpoint not found." } });
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: { code: "BAD_REQUEST", message: "Invalid request." } });
    return;
  }
  // Do not log request bodies or personal data.
  console.error("[error]", err instanceof Error ? `${err.name}: ${err.message}` : "unknown error");
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Unexpected server error." } });
}
