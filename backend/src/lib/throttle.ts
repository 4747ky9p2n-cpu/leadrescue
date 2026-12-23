import type { Request } from "express";
import { prisma } from "./prisma.js";

export const FIFTEEN_MINUTES = 15 * 60 * 1000;
export const ONE_HOUR = 60 * 60 * 1000;

/**
 * Attempts are counted in fixed windows and stored in Postgres, so every
 * serverless instance shares the same counters.
 */
export interface ThrottleRule {
  key: string;
  limit: number;
  windowMs: number;
}

export function clientIp(req: Request): string {
  return req.ip ?? "unknown";
}

function blockedUntil(row: { attempts: number; resetAt: Date } | null, limit: number, now: Date): Date | null {
  return row && row.attempts >= limit && row.resetAt > now ? row.resetAt : null;
}

/** Returns the seconds to wait when any rule is blocked, otherwise null. */
export async function throttleRetryAfter(rules: ThrottleRule[], now = new Date()): Promise<number | null> {
  if (rules.length === 0) return null;
  const rows = await prisma.authThrottle.findMany({ where: { key: { in: rules.map((rule) => rule.key) } } });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const retryAt = rules
    .map((rule) => blockedUntil(byKey.get(rule.key) ?? null, rule.limit, now))
    .filter((date): date is Date => date !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  if (!retryAt) return null;
  return Math.max(1, Math.ceil((retryAt.getTime() - now.getTime()) / 1000));
}

async function bump(rule: ThrottleRule, now: Date): Promise<void> {
  const resetAt = new Date(now.getTime() + rule.windowMs);
  const existing = await prisma.authThrottle.findUnique({ where: { key: rule.key } });
  if (!existing || existing.resetAt <= now) {
    await prisma.authThrottle.upsert({
      where: { key: rule.key },
      create: { key: rule.key, attempts: 1, resetAt },
      update: { attempts: 1, resetAt },
    });
    return;
  }
  await prisma.authThrottle.update({ where: { key: rule.key }, data: { attempts: { increment: 1 } } });
}

/** Counts one attempt for every rule. */
export async function recordThrottle(rules: ThrottleRule[], now = new Date()): Promise<void> {
  await Promise.all(rules.map((rule) => bump(rule, now)));
}

/** Clears one counter, e.g. after a successful password check. */
export async function clearThrottle(key: string): Promise<void> {
  await prisma.authThrottle.deleteMany({ where: { key } });
}
