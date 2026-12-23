import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated } from "../middleware/auth.js";
import { badRequest, conflict, notFound, registrationDisabled, tooManyRequests, unauthorized } from "../lib/errors.js";
import { parseBody } from "../lib/validation.js";
import { createRefreshToken, hashToken, signAccessToken } from "../lib/security.js";
import { env } from "../config/env.js";
import { logActivity } from "../lib/activity.js";
import { clearThrottle, clientIp, FIFTEEN_MINUTES, ONE_HOUR, recordThrottle, throttleRetryAfter, type ThrottleRule } from "../lib/throttle.js";

const router = Router();

const DEFAULT_TEMPLATES = [
  {
    name: "Verpasster Anruf – Deutsch",
    language: "de",
    isDefault: true,
    body: "Guten Tag! Wir haben Ihren Anruf leider verpasst. Worum geht es bei Ihrer Anfrage? Wir melden uns schnellstmöglich bei Ihnen.",
  },
  {
    name: "Missed call – English",
    language: "en",
    isDefault: true,
    body: "Hello! Sorry we missed your call. How can we help you? Our team will get back to you as soon as possible.",
  },
];

const DEFAULT_SETTINGS = {
  delaySeconds: 30,
  duplicatePrevention: true,
  maxMessagesPerNumberPerDay: 1,
  quietHours: { enabled: false, start: "20:00", end: "07:00" },
  respondOutsideWorkingHours: false,
};

const DEFAULT_WORKING_HOURS = {
  timezone: "Europe/Berlin",
  days: {
    mon: { open: "08:00", close: "17:00" },
    tue: { open: "08:00", close: "17:00" },
    wed: { open: "08:00", close: "17:00" },
    thu: { open: "08:00", close: "17:00" },
    fri: { open: "08:00", close: "17:00" },
    sat: null,
    sun: null,
  },
};

const LOGIN_LIMITS = { account: 5, ip: 20 };
const PASSWORD_LIMITS = { account: 5, ip: 20 };
const REGISTER_LIMIT_PER_IP = 5;

const loginAccountKey = (email: string) => `login:account:${email}`;
const passwordAccountKey = (userId: string) => `password-change:account:${userId}`;

function loginRules(req: Request, email: string): ThrottleRule[] {
  return [
    { key: loginAccountKey(email), limit: LOGIN_LIMITS.account, windowMs: FIFTEEN_MINUTES },
    { key: `login:ip:${clientIp(req)}`, limit: LOGIN_LIMITS.ip, windowMs: FIFTEEN_MINUTES },
  ];
}

function passwordChangeRules(req: Request, userId: string): ThrottleRule[] {
  return [
    { key: passwordAccountKey(userId), limit: PASSWORD_LIMITS.account, windowMs: FIFTEEN_MINUTES },
    { key: `password-change:ip:${clientIp(req)}`, limit: PASSWORD_LIMITS.ip, windowMs: FIFTEEN_MINUTES },
  ];
}

function registerRules(req: Request): ThrottleRule[] {
  return [{ key: `register:ip:${clientIp(req)}`, limit: REGISTER_LIMIT_PER_IP, windowMs: ONE_HOUR }];
}

async function rejectWhenThrottled(res: Response, rules: ThrottleRule[], message: string) {
  const retryAfter = await throttleRetryAfter(rules);
  if (retryAfter === null) return;
  res.setHeader("Retry-After", String(retryAfter));
  throw tooManyRequests(message);
}

const emailSchema = z.string().trim().toLowerCase().email().max(254);
const passwordSchema = z.string().min(8, "Password must have at least 8 characters.").max(200);

const registerSchema = z.object({
  organizationName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(120),
  email: emailSchema,
  password: passwordSchema,
  locale: z.enum(["de", "en"]).default("de"),
  timezone: z.string().trim().min(1).max(64).default("Europe/Berlin"),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});

function publicUser(user: { id: string; organizationId: string; name: string; email: string; role: string; emailVerified: boolean }) {
  return {
    id: user.id,
    organizationId: user.organizationId,
    name: user.name,
    email: user.email,
    role: user.role,
    emailVerified: user.emailVerified,
  };
}

async function issueSession(
  user: { id: string; organizationId: string; role: "owner" | "admin" | "employee" },
  userAgent?: string,
) {
  const refresh = createRefreshToken();
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      organizationId: user.organizationId,
      tokenHash: refresh.hash,
      expiresAt: refresh.expiresAt,
      userAgent: userAgent?.slice(0, 200),
    },
  });
  const accessToken = signAccessToken({
    sub: user.id,
    org: user.organizationId,
    role: user.role,
    sid: session.id,
  });
  return {
    accessToken,
    refreshToken: refresh.token,
    expiresIn: env.accessTokenTtlMinutes * 60,
  };
}

router.post("/register", async (req, res) => {
  if (!env.allowRegistration) throw registrationDisabled();
  const body = parseBody(registerSchema, req.body);
  const throttleRules = registerRules(req);
  await rejectWhenThrottled(res, throttleRules, "Too many registration attempts. Please try again later.");
  // Every valid request counts, including duplicates, so guessing emails stops early.
  await recordThrottle(throttleRules);

  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) {
    throw conflict("EMAIL_TAKEN", "An account with this email already exists.");
  }

  const passwordHash = await bcrypt.hash(body.password, 12);

  const { organization, user } = await prisma.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: {
        name: body.organizationName,
        email: body.email,
        mode: "demo",
        plan: "starter",
        subscriptionStatus: "none",
        locale: body.locale,
        timezone: body.timezone,
      },
    });
    const user = await tx.user.create({
      data: {
        organizationId: organization.id,
        name: body.name,
        email: body.email,
        role: "owner",
        passwordHash,
      },
    });
    await tx.messageTemplate.createMany({
      data: DEFAULT_TEMPLATES.map((template) => ({ ...template, organizationId: organization.id })),
    });
    const defaultTemplate = await tx.messageTemplate.findFirst({
      where: { organizationId: organization.id, language: body.locale, isDefault: true },
    });
    await tx.automation.create({
      data: {
        organizationId: organization.id,
        name: "Missed-call follow-up",
        trigger: "call.missed",
        messageTemplateId: defaultTemplate?.id,
        enabled: false,
        status: "needs_configuration",
        settings: DEFAULT_SETTINGS,
        workingHours: DEFAULT_WORKING_HOURS,
      },
    });
    await tx.subscription.create({
      data: { organizationId: organization.id, plan: "starter", status: "none" },
    });
    await logActivity(tx, {
      organizationId: organization.id,
      userId: user.id,
      action: "organization.created",
      entityType: "organization",
      entityId: organization.id,
    });
    return { organization, user };
  });

  const tokens = await issueSession(user, req.header("user-agent"));

  res.status(201).json({
    data: {
      user: publicUser(user),
      organization: {
        id: organization.id,
        name: organization.name,
        plan: organization.plan,
        mode: organization.mode,
        readOnly: env.demoReadOnly && organization.mode === "demo",
        locale: organization.locale,
        timezone: organization.timezone,
      },
      ...tokens,
    },
    meta: { mode: organization.mode, demo: true },
  });
});

router.post("/login", async (req, res) => {
  const body = parseBody(loginSchema, req.body);
  const throttleRules = loginRules(req, body.email);

  // Reject blocked attempts before hashing the password so guessing stays cheap for us.
  await rejectWhenThrottled(res, throttleRules, "Too many login attempts. Please try again later.");

  const user = await prisma.user.findUnique({
    where: { email: body.email },
    include: { organization: { select: { id: true, name: true, plan: true, mode: true, locale: true, timezone: true, deletedAt: true } } },
  });

  const passwordOk = user ? await bcrypt.compare(body.password, user.passwordHash) : false;
  if (!user || !passwordOk || !user.isActive || user.organization.deletedAt) {
    await recordThrottle(throttleRules);
    // Same message for unknown email and wrong password to avoid account enumeration.
    throw unauthorized("Invalid email or password.");
  }

  await clearThrottle(loginAccountKey(body.email));
  const tokens = await issueSession(user, req.header("user-agent"));
  res.json({
    data: {
      user: publicUser(user),
      organization: {
        id: user.organization.id,
        name: user.organization.name,
        plan: user.organization.plan,
        mode: user.organization.mode,
        readOnly: env.demoReadOnly && user.organization.mode === "demo",
        locale: user.organization.locale,
        timezone: user.organization.timezone,
      },
      ...tokens,
    },
    meta: { mode: user.organization.mode, demo: user.organization.mode === "demo" },
  });
});

router.post("/refresh", async (req, res) => {
  const body = parseBody(z.object({ refreshToken: z.string().min(20).max(200) }), req.body);
  const hash = hashToken(body.refreshToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash: hash },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.user.isActive) {
    throw unauthorized("Refresh token is invalid or expired.");
  }

  const rotated = createRefreshToken();
  const [, newSession] = await prisma.$transaction([
    prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } }),
    prisma.session.create({
      data: {
        userId: session.userId,
        organizationId: session.organizationId,
        tokenHash: rotated.hash,
        expiresAt: rotated.expiresAt,
        userAgent: req.header("user-agent")?.slice(0, 200),
      },
    }),
  ]);

  const accessToken = signAccessToken({
    sub: session.user.id,
    org: session.user.organizationId,
    role: session.user.role,
    sid: newSession.id,
  });

  res.json({
    data: {
      accessToken,
      refreshToken: rotated.token,
      expiresIn: env.accessTokenTtlMinutes * 60,
    },
  });
});

router.post("/logout", async (req, res) => {
  const body = parseBody(z.object({ refreshToken: z.string().min(20).max(200).optional() }), req.body ?? {});
  if (body.refreshToken) {
    await prisma.session.updateMany({
      where: { tokenHash: hashToken(body.refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  res.status(204).end();
});

router.get("/me", authenticate, async (req, res) => {
  const auth = assertAuthenticated(req);
  const [user, organization, unreadNotifications] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: auth.id } }),
    prisma.organization.findUniqueOrThrow({ where: { id: auth.organizationId } }),
    prisma.notification.count({ where: { organizationId: auth.organizationId, read: false } }),
  ]);
  res.json({
    data: {
      user: publicUser(user),
      organization: {
        id: organization.id,
        name: organization.name,
        email: organization.email,
        plan: organization.plan,
        subscriptionStatus: organization.subscriptionStatus,
        mode: organization.mode,
        readOnly: env.demoReadOnly && organization.mode === "demo",
        locale: organization.locale,
        timezone: organization.timezone,
        country: organization.country,
      },
      unreadNotifications,
    },
    meta: { mode: organization.mode, demo: organization.mode === "demo" },
  });
});

router.post("/password/change", authenticate, async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(
    z.object({ currentPassword: z.string().min(1).max(200), newPassword: passwordSchema }),
    req.body,
  );
  const throttleRules = passwordChangeRules(req, auth.id);
  await rejectWhenThrottled(res, throttleRules, "Too many password attempts. Please try again later.");

  const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.id } });
  const ok = await bcrypt.compare(body.currentPassword, user.passwordHash);
  if (!ok) {
    await recordThrottle(throttleRules);
    throw badRequest("Current password is not correct.");
  }
  await clearThrottle(passwordAccountKey(auth.id));

  const passwordHash = await bcrypt.hash(body.newPassword, 12);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    // Revoke every other session; the current session stays valid.
    prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null, id: { not: auth.sessionId } },
      data: { revokedAt: new Date() },
    }),
  ]);
  await logActivity(prisma, {
    organizationId: auth.organizationId,
    userId: auth.id,
    action: "user.password_changed",
    entityType: "user",
    entityId: auth.id,
  });
  res.status(204).end();
});

router.get("/sessions", authenticate, async (req, res) => {
  const auth = assertAuthenticated(req);
  const sessions = await prisma.session.findMany({
    where: { userId: auth.id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, userAgent: true, createdAt: true, expiresAt: true },
  });
  res.json({
    data: sessions.map((session) => ({ ...session, current: session.id === auth.sessionId })),
  });
});

router.delete("/sessions/:id", authenticate, async (req, res) => {
  const auth = assertAuthenticated(req);
  const result = await prisma.session.updateMany({
    where: { id: String(req.params.id), userId: auth.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (result.count === 0) throw notFound("Session not found.");
  res.status(204).end();
});

export default router;
