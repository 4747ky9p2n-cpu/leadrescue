import type { NextFunction, Request, Response } from "express";

/**
 * Structured request log without personal data.
 * Logs method, path, status and duration only: no query string, no body, no IP,
 * no user id, no tokens. Invite tokens in the path are redacted.
 */
export function requestLog(req: Request, res: Response, next: NextFunction) {
  const startedAt = process.hrtime.bigint();
  res.on("finish", () => {
    const path = req.originalUrl.split("?")[0]!.replace(/(\/auth\/invites\/)[^/]+/, "$1[redacted]");
    if (path === "/health") return;
    const durationMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
    console.log(JSON.stringify({ level: "info", msg: "request", method: req.method, path, status: res.statusCode, durationMs }));
  });
  next();
}
