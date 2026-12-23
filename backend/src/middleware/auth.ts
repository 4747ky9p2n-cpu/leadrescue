import type { NextFunction, Request, Response } from "express";
import type { OrgMode, Role } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { verifyAccessToken } from "../lib/security.js";
import { demoReadOnly, forbidden, trialExpired, unauthorized } from "../lib/errors.js";
import { isBillingLocked } from "../lib/trial.js";
import { env } from "../config/env.js";

/**
 * Verifies the access token and loads the user on every request.
 * The organization always comes from the token, never from the request body.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) {
    throw unauthorized();
  }
  const token = header.slice("Bearer ".length).trim();

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw unauthorized("Invalid or expired access token.");
  }

  const [user, session] = await Promise.all([
    prisma.user.findFirst({
      where: { id: payload.sub, organizationId: payload.org, isActive: true },
      include: { organization: { select: { deletedAt: true, mode: true, subscriptionStatus: true, trialEndsAt: true } } },
    }),
    prisma.session.findFirst({ where: { id: payload.sid, revokedAt: null, expiresAt: { gt: new Date() } } }),
  ]);

  if (!user || !session || session.userId !== user.id || user.organization.deletedAt) {
    throw unauthorized("Session is no longer valid.");
  }

  // Read-only demo: block every change except sign-out and ending one's own other sessions.
  if (env.demoReadOnly && user.organization.mode === "demo" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const authSelfService = req.baseUrl === "/api/v1/auth" && req.path !== "/password/change";
    // Billing routes answer 402 themselves in demo mode (no payment, honest message).
    const billingSelfCheck = req.baseUrl === "/api/v1/billing" && (req.path === "/checkout" || req.path === "/portal");
    if (!authSelfService && !billingSelfCheck) throw demoReadOnly();
  }

  // Live trial: after the free trial ends without a paid plan, only reading, sign-out and billing stay available.
  if (isBillingLocked(user.organization) && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const authSelfService = req.baseUrl === "/api/v1/auth" && req.path !== "/password/change";
    const billingSelfCheck = req.baseUrl === "/api/v1/billing" && (req.path === "/checkout" || req.path === "/portal");
    const deleteAccount = req.baseUrl === "/api/v1/settings" && req.path === "/organization" && req.method === "DELETE";
    if (!authSelfService && !billingSelfCheck && !deleteAccount) throw trialExpired();
  }

  req.user = {
    id: user.id,
    organizationId: user.organizationId,
    role: user.role,
    orgMode: user.organization.mode,
    name: user.name,
    email: user.email,
    sessionId: session.id,
  };
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) {
      throw forbidden("Your role does not allow this action.");
    }
    next();
  };
}

/** Employees only see leads assigned to them. Owners and admins see all leads of their organization. */
export function isEmployee(req: Request): boolean {
  return req.user?.role === "employee";
}

export function assertAuthenticated(req: Request): Express.AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

/** Response metadata that marks sample data clearly. */
export function responseMeta(req: Request, extra: Record<string, unknown> = {}) {
  const mode: OrgMode = req.user?.orgMode ?? "demo";
  return { mode, demo: mode === "demo", ...extra };
}
