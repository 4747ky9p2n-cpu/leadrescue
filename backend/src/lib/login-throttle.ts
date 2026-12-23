import type { Request } from "express";
import { prisma } from "./prisma.js";

/** Failed logins are counted in fixed 15 minute windows, stored in Postgres so every serverless instance shares them. */
const WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LIMITS = { account: 5, ip: 20 };

export interface LoginThrottleKeys {
  account: string;
  ip: string;
}

export function loginThrottleKeys(req: Request, email: string): LoginThrottleKeys {
  return {
    account: `login:account:${email}`,
    ip: `login:ip:${req.ip ?? "unknown"}`,
  };
}

function blockedUntil(row: { attempts: number; resetAt: Date } | null, limit: number, now: Date): Date | null {
  return row && row.attempts >= limit && row.resetAt > now ? row.resetAt : null;
}

/** Returns the seconds to wait when the account or the IP is blocked, otherwise null. */
export async function checkLoginThrottle(keys: LoginThrottleKeys, now = new Date()): Promise<number | null> {
  const [account, ip] = await Promise.all([
    prisma.authThrottle.findUnique({ where: { key: keys.account } }),
    prisma.authThrottle.findUnique({ where: { key: keys.ip } }),
  ]);
  const retryAt = [blockedUntil(account, LOGIN_LIMITS.account, now), blockedUntil(ip, LOGIN_LIMITS.ip, now)]
    .filter((date): date is Date => date !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  if (!retryAt) return null;
  return Math.max(1, Math.ceil((retryAt.getTime() - now.getTime()) / 1000));
}

async function bump(key: string, now: Date): Promise<void> {
  const resetAt = new Date(now.getTime() + WINDOW_MS);
  const existing = await prisma.authThrottle.findUnique({ where: { key } });
  if (!existing || existing.resetAt <= now) {
    await prisma.authThrottle.upsert({
      where: { key },
      create: { key, attempts: 1, resetAt },
      update: { attempts: 1, resetAt },
    });
    return;
  }
  await prisma.authThrottle.update({ where: { key }, data: { attempts: { increment: 1 } } });
}

/** Counts one failed login against the account and the IP. */
export async function recordLoginFailure(keys: LoginThrottleKeys, now = new Date()): Promise<void> {
  await Promise.all([bump(keys.account, now), bump(keys.ip, now)]);
}

/** Clears the account counter after a successful login. The IP counter keeps its failures. */
export async function clearAccountFailures(accountKey: string): Promise<void> {
  await prisma.authThrottle.deleteMany({ where: { key: accountKey } });
}
