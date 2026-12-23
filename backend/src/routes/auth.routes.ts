import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated } from "../middleware/auth.js";
import { badRequest, conflict, inviteInvalid, notFound, registrationDisabled, tooManyRequests, unauthorized } from "../lib/errors.js";
import { sendEmail } from "../lib/email.js";
import { createInviteToken, findValidInvite, inviteHash, inviteUrl } from "../lib/invites.js";
import { parseBody } from "../lib/validation.js";
import { createRefreshToken, hashToken, signAccessToken } from "../lib/security.js";
import { env } from "../config/env.js";
import { trialEndFrom, trialKeyForEmail, trialState } from "../lib/trial.js";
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
  organizationName: z.string().trim().min(2).max(120).optional(),
  name: z.string().trim().min(2).max(120),
  email: emailSchema,
  password: passwordSchema,
  locale: z.enum(["de", "en"]).default("de"),
  timezone: z.string().trim().min(1).max(64).default("Europe/Berlin"),
  inviteToken: z.string().min(20).max(200).optional(),
});

function publicOrganization(organization: {
  id: string;
  name: string;
  plan: string;
  mode: "demo" | "live";
  locale: string;
  timezone: string;
  subscriptionStatus: "none" | "trialing" | "active" | "past_due" | "canceled";
  trialEndsAt: Date | null;
}) {
  const trial = trialState(organization);
  return {
    id: organization.id,
    name: organization.name,
    plan: organization.plan,
    mode: organization.mode,
    readOnly: env.demoReadOnly && organization.mode === "demo",
    subscriptionStatus: organization.subscriptionStatus,
    trialEndsAt: organization.trialEndsAt,
    trialActive: trial === "active",
    billingRequired: trial === "expired",
    locale: organization.locale,
    timezone: organization.timezone,
  };
}

/** Creates the default templates, automation and subscription for a fresh organization. */
async function scaffoldOrganization(
  tx: Prisma.TransactionClient,
  organizationId: string,
  locale: string,
  subscriptionStatus: "none" | "trialing" = "none",
) {
  await tx.messageTemplate.createMany({
    data: DEFAULT_TEMPLATES.map((template) => ({ ...template, organizationId })),
  });
  const defaultTemplate = await tx.messageTemplate.findFirst({
    where: { organizationId, language: locale, isDefault: true },
  });
  await tx.automation.create({
    data: {
      organizationId,
      name: "Missed-call follow-up",
      trigger: "call.missed",
      messageTemplateId: defaultTemplate?.id,
      enabled: false,
      status: "needs_configuration",
      settings: DEFAULT_SETTINGS,
      workingHours: DEFAULT_WORKING_HOURS,
    },
  });
  await tx.subscription.create({ data: { organizationId, plan: "starter", status: subscriptionStatus } });
}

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
  const body = parseBody(registerSchema, req.body);
  // Open registration can be closed while invitations still allow a new organization.
  const invite = body.inviteToken ? await findValidInvite(body.inviteToken, "organization") : null;
  if (body.inviteToken && !invite) throw inviteInvalid();
  if (!invite && !env.allowRegistration) throw registrationDisabled();

  const organizationName = body.organizationName ?? invite?.organizationName ?? "";
  if (organizationName.length < 2) {
    throw badRequest("Invalid request body.", { organizationName: ["Required"] });
  }
  if (invite && invite.email !== body.email) {
    throw badRequest("This invitation is for a different email address.");
  }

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
    if (invite) {
      const claimed = await tx.invite.updateMany({
        where: { id: invite.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count === 0) throw conflict("INVITE_USED", "This invitation was already used.");
    }
    // Invited customers get a real workspace (live) with one short free trial per business. Open local registration keeps demo mode.
    let trialEndsAt: Date | null = null;
    let claimKey: string | null = null;
    if (invite) {
      claimKey = trialKeyForEmail(body.email);
      const priorClaim = await tx.trialClaim.findUnique({ where: { key: claimKey } });
      // One free trial per business: known businesses start with an expired trial and must book a plan right away.
      trialEndsAt = priorClaim ? new Date(Date.now() - 1000) : trialEndFrom();
    }
    const organization = await tx.organization.create({
      data: {
        name: organizationName,
        email: body.email,
        mode: invite ? "live" : "demo",
        plan: "starter",
        subscriptionStatus: invite ? "trialing" : "none",
        trialEndsAt,
        locale: body.locale,
        timezone: body.timezone,
      },
    });
    if (invite && claimKey) {
      await tx.trialClaim.upsert({
        where: { key: claimKey },
        create: { key: claimKey, email: body.email, organizationId: organization.id },
        update: { organizationId: organization.id },
      });
    }
    const user = await tx.user.create({
      data: {
        organizationId: organization.id,
        name: body.name,
        email: body.email,
        role: "owner",
        passwordHash,
        emailVerified: Boolean(invite),
      },
    });
    await scaffoldOrganization(tx, organization.id, body.locale, invite ? "trialing" : "none");
    await logActivity(tx, {
      organizationId: organization.id,
      userId: user.id,
      action: "organization.created",
      entityType: "organization",
      entityId: organization.id,
      metadata: { via: invite ? "invite" : "registration" },
    });
    return { organization, user };
  });

  const tokens = await issueSession(user, req.header("user-agent"));

  res.status(201).json({
    data: { user: publicUser(user), organization: publicOrganization(organization), ...tokens },
    meta: { mode: organization.mode, demo: organization.mode === "demo" },
  });
});

/* --------------------------- Password reset ------------------------------ */

router.post("/password/forgot", async (req, res) => {
  const body = parseBody(z.object({ email: emailSchema }), req.body);
  const rules: ThrottleRule[] = [{ key: `password-forgot:ip:${clientIp(req)}`, limit: 10, windowMs: FIFTEEN_MINUTES }];
  await rejectWhenThrottled(res, rules, "Too many requests. Please try again later.");
  await recordThrottle(rules);

  const user = await prisma.user.findUnique({
    where: { email: body.email },
    include: { organization: { select: { deletedAt: true } } },
  });
  if (user && user.isActive && !user.organization.deletedAt) {
    const { token, hash } = createInviteToken();
    const expiresAt = new Date(Date.now() + ONE_HOUR);
    await prisma.$transaction([
      // Only the newest reset link stays valid.
      prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
      prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hash, expiresAt } }),
    ]);
    const link = `${env.webUrl}/reset-password?token=${token}`;
    const result = await sendEmail({
      to: user.email,
      subject: "MissedLead: Passwort zurücksetzen",
      text: `Guten Tag,\n\nhier können Sie Ihr Passwort zurücksetzen. Der Link ist 1 Stunde gültig:\n${link}\n\nWenn Sie das nicht angefordert haben, ignorieren Sie diese E-Mail.`,
    });
    // Local development only: without email provider, print the link to the server console.
    if (!result.sent && !env.isProduction) console.log(`[email] password reset link (dev only): ${link}`);
  }

  // Same answer for known and unknown emails to avoid account enumeration.
  res.status(202).json({
    data: { message: "If an account exists for this email, a reset link was sent." },
    meta: { emailConfigured: env.emailConfigured },
  });
});

router.post("/password/reset", async (req, res) => {
  const body = parseBody(z.object({ token: z.string().min(20).max(200), newPassword: passwordSchema }), req.body);
  const rules: ThrottleRule[] = [{ key: `password-reset:ip:${clientIp(req)}`, limit: 10, windowMs: FIFTEEN_MINUTES }];
  await rejectWhenThrottled(res, rules, "Too many requests. Please try again later.");
  await recordThrottle(rules);

  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: inviteHash(body.token) },
    include: { user: { include: { organization: { select: { deletedAt: true } } } } },
  });
  if (
    !record ||
    record.usedAt ||
    record.expiresAt <= new Date() ||
    !record.user.isActive ||
    record.user.organization.deletedAt
  ) {
    throw badRequest("This reset link is invalid or expired.");
  }

  const passwordHash = await bcrypt.hash(body.newPassword, 12);
  await prisma.$transaction([
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    // A reset signs out every existing session.
    prisma.session.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await logActivity(prisma, {
    organizationId: record.user.organizationId,
    userId: record.userId,
    action: "user.password_reset",
    entityType: "user",
    entityId: record.userId,
  });
  res.status(204).end();
});

/* ------------------------------- Invites --------------------------------- */

router.get("/invites/:token", async (req, res) => {
  const invite = await findValidInvite(String(req.params.token));
  if (!invite) throw inviteInvalid();
  res.json({
    data: {
      kind: invite.kind,
      email: invite.email,
      role: invite.role,
      organizationName: invite.organization?.name ?? invite.organizationName ?? null,
      expiresAt: invite.expiresAt,
    },
  });
});

const inviteAcceptSchema = z.object({
  name: z.string().trim().min(2).max(120),
  password: passwordSchema,
  organizationName: z.string().trim().min(2).max(120).optional(),
  locale: z.enum(["de", "en"]).default("de"),
  timezone: z.string().trim().min(1).max(64).default("Europe/Berlin"),
});

router.post("/invites/:token/accept", async (req, res) => {
  const invite = await findValidInvite(String(req.params.token));
  if (!invite) throw inviteInvalid();
  const body = parseBody(inviteAcceptSchema, req.body);
  const rules: ThrottleRule[] = [{ key: `invite-accept:ip:${clientIp(req)}`, limit: 10, windowMs: FIFTEEN_MINUTES }];
  await rejectWhenThrottled(res, rules, "Too many requests. Please try again later.");
  await recordThrottle(rules);

  const existing = await prisma.user.findUnique({ where: { email: invite.email } });
  if (existing) {
    throw conflict("EMAIL_TAKEN", "An account with this email already exists. Sign in instead.");
  }

  const passwordHash = await bcrypt.hash(body.password, 12);
  const { organization, user } = await prisma.$transaction(async (tx) => {
    const claimed = await tx.invite.updateMany({
      where: { id: invite.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count === 0) throw conflict("INVITE_USED", "This invitation was already used.");

    if (invite.kind === "team" && invite.organizationId) {
      const organization = await tx.organization.findUniqueOrThrow({ where: { id: invite.organizationId } });
      const user = await tx.user.create({
        data: {
          organizationId: organization.id,
          name: body.name,
          email: invite.email,
          role: invite.role,
          passwordHash,
          emailVerified: true,
        },
      });
      await logActivity(tx, {
        organizationId: organization.id,
        userId: user.id,
        action: "team.invite_accepted",
        entityType: "user",
        entityId: user.id,
      });
      return { organization, user };
    }

    const claimKey = trialKeyForEmail(invite.email);
    const priorClaim = await tx.trialClaim.findUnique({ where: { key: claimKey } });
    // One free trial per business: known businesses start with an expired trial and must book a plan right away.
    const trialEndsAt = priorClaim ? new Date(Date.now() - 1000) : trialEndFrom();
    const organization = await tx.organization.create({
      data: {
        name: body.organizationName ?? invite.organizationName ?? "Mein Betrieb",
        email: invite.email,
        mode: "live",
        plan: "starter",
        subscriptionStatus: "trialing",
        trialEndsAt,
        locale: body.locale,
        timezone: body.timezone,
      },
    });
    await tx.trialClaim.upsert({
      where: { key: claimKey },
      create: { key: claimKey, email: invite.email, organizationId: organization.id },
      update: { organizationId: organization.id },
    });
    const user = await tx.user.create({
      data: {
        organizationId: organization.id,
        name: body.name,
        email: invite.email,
        role: "owner",
        passwordHash,
        emailVerified: true,
      },
    });
    await scaffoldOrganization(tx, organization.id, body.locale, "trialing");
    await logActivity(tx, {
      organizationId: organization.id,
      userId: user.id,
      action: "organization.created",
      entityType: "organization",
      entityId: organization.id,
      metadata: { via: "invite" },
    });
    return { organization, user };
  });

  const tokens = await issueSession(user, req.header("user-agent"));
  res.status(201).json({
    data: { user: publicUser(user), organization: publicOrganization(organization), ...tokens },
    meta: { mode: organization.mode, demo: organization.mode === "demo" },
  });
});

router.post("/login", async (req, res) => {
  const body = parseBody(loginSchema, req.body);
  const throttleRules = loginRules(req, body.email);

  // Reject blocked attempts before hashing the password so guessing stays cheap for us.
  await rejectWhenThrottled(res, throttleRules, "Too many login attempts. Please try again later.");

  const user = await prisma.user.findUnique({
    where: { email: body.email },
    include: { organization: { select: { id: true, name: true, plan: true, mode: true, locale: true, timezone: true, deletedAt: true, subscriptionStatus: true, trialEndsAt: true } } },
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
      organization: publicOrganization(user.organization),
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
  const [user, organization, unreadNotifications, newRequests] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: auth.id } }),
    prisma.organization.findUniqueOrThrow({ where: { id: auth.organizationId } }),
    prisma.notification.count({ where: { organizationId: auth.organizationId, read: false } }),
    prisma.customerRequest.count({
      where: {
        organizationId: auth.organizationId,
        status: "new",
        ...(auth.role === "employee" ? { assignedUserId: auth.id } : {}),
      },
    }),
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
        trialEndsAt: organization.trialEndsAt,
        trialActive: trialState(organization) === "active",
        billingRequired: trialState(organization) === "expired",
        mode: organization.mode,
        readOnly: env.demoReadOnly && organization.mode === "demo",
        locale: organization.locale,
        timezone: organization.timezone,
        country: organization.country,
      },
      unreadNotifications,
      newRequests,
      // Which optional integrations are actually configured on this server.
      features: {
        ai: env.aiConfigured,
        billing: env.stripeConfigured,
        email: env.emailConfigured,
        telephony: env.twilioConfigured,
      },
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
