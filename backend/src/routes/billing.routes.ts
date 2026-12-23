import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { authenticate, assertAuthenticated, requireRole, responseMeta } from "../middleware/auth.js";
import { ApiError, conflict } from "../lib/errors.js";
import { parseBody } from "../lib/validation.js";
import { logActivity } from "../lib/activity.js";
import { PLAN_CATALOG, isPlan, priceIdForPlan, stripeRequest } from "../lib/stripe.js";
import { monthPeriod } from "../lib/automation.js";
import { trialState } from "../lib/trial.js";

const router = Router();
router.use(authenticate);

router.get("/", async (req, res) => {
  const auth = assertAuthenticated(req);
  const [org, subscription, members, phoneNumbers, automations, usage] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: auth.organizationId },
      select: { plan: true, subscriptionStatus: true, trialEndsAt: true, mode: true },
    }),
    prisma.subscription.findUnique({ where: { organizationId: auth.organizationId } }),
    prisma.user.count({ where: { organizationId: auth.organizationId, isActive: true } }),
    prisma.phoneNumber.count({ where: { organizationId: auth.organizationId, active: true } }),
    prisma.automation.count({ where: { organizationId: auth.organizationId } }),
    prisma.usageCounter.findUnique({
      where: { organizationId_period: { organizationId: auth.organizationId, period: monthPeriod(new Date()) } },
    }),
  ]);

  const trial = trialState(org);
  res.json({
    data: {
      plan: org.plan,
      subscriptionStatus: org.subscriptionStatus,
      trialEndsAt: org.trialEndsAt,
      trialActive: trial === "active",
      trialExpired: trial === "expired",
      mode: org.mode,
      currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
      hasCustomer: Boolean(subscription?.stripeCustomerId),
      providerConfigured: env.stripeConfigured,
      limits: PLAN_CATALOG[org.plan].limits,
      usage: {
        members,
        phoneNumbers,
        automations,
        smsSent: usage?.smsSent ?? 0,
        period: monthPeriod(new Date()),
      },
      plans: (Object.keys(PLAN_CATALOG) as (keyof typeof PLAN_CATALOG)[]).map((plan) => ({
        id: plan,
        name: PLAN_CATALOG[plan].name,
        priceEur: PLAN_CATALOG[plan].priceEur,
        limits: PLAN_CATALOG[plan].limits,
      })),
    },
    meta: responseMeta(req, { billingConfigured: env.stripeConfigured }),
  });
});

const checkoutSchema = z.object({ plan: z.enum(["starter", "professional", "business"]) });

/** Starts a Stripe Checkout for a subscription. Demo organizations never pay. */
router.post("/checkout", requireRole("owner"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(checkoutSchema, req.body);
  if (auth.orgMode === "demo") {
    throw new ApiError(402, "PAYMENT_NOT_AVAILABLE", "Demo mode: no payment is taken. Billing is available for live organizations only.");
  }
  if (!env.stripeConfigured) {
    throw conflict("BILLING_NOT_CONFIGURED", "Billing is not configured on this server.");
  }
  const priceId = priceIdForPlan(body.plan);
  if (!priceId) {
    throw conflict("PRICE_NOT_CONFIGURED", `No Stripe price is configured for the ${body.plan} plan.`);
  }

  const [organization, subscription] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: auth.organizationId }, select: { id: true, name: true, email: true, plan: true, subscriptionStatus: true } }),
    prisma.subscription.findUnique({ where: { organizationId: auth.organizationId } }),
  ]);

  let customerId = subscription?.stripeCustomerId ?? null;
  if (!customerId) {
    const customer = await stripeRequest<{ id: string }>("POST", "/v1/customers", {
      email: organization.email,
      name: organization.name,
      "metadata[organizationId]": organization.id,
    });
    customerId = customer.id;
    await prisma.subscription.upsert({
      where: { organizationId: organization.id },
      create: { organizationId: organization.id, plan: organization.plan, status: organization.subscriptionStatus, stripeCustomerId: customerId },
      update: { stripeCustomerId: customerId },
    });
  }

  const session = await stripeRequest<{ id: string; url: string }>("POST", "/v1/checkout/sessions", {
    mode: "subscription",
    // Stripe accounts with Managed Payments enabled require a product tax code; disable it per session until tax codes are set.
    "managed_payments[enabled]": "false",
    customer: customerId,
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${env.webUrl}/billing?checkout=success`,
    cancel_url: `${env.webUrl}/billing?checkout=cancel`,
    client_reference_id: organization.id,
    "subscription_data[metadata][organizationId]": organization.id,
    "subscription_data[metadata][plan]": body.plan,
  });
  await logActivity(prisma, {
    organizationId: auth.organizationId,
    userId: auth.id,
    action: "billing.checkout_started",
    entityType: "organization",
    entityId: auth.organizationId,
    metadata: { plan: body.plan },
  });
  res.json({ data: { id: session.id, url: session.url }, meta: responseMeta(req) });
});

/** Opens the Stripe Billing Portal for the existing customer. */
router.post("/portal", requireRole("owner"), async (req, res) => {
  const auth = assertAuthenticated(req);
  if (auth.orgMode === "demo") {
    throw new ApiError(402, "PAYMENT_NOT_AVAILABLE", "Demo mode: no payment is taken. Billing is available for live organizations only.");
  }
  if (!env.stripeConfigured) {
    throw conflict("BILLING_NOT_CONFIGURED", "Billing is not configured on this server.");
  }
  const subscription = await prisma.subscription.findUnique({ where: { organizationId: auth.organizationId } });
  if (!subscription?.stripeCustomerId) {
    throw conflict("NO_CUSTOMER", "No billing customer exists yet. Choose a plan first.");
  }
  const session = await stripeRequest<{ url: string }>("POST", "/v1/billing_portal/sessions", {
    customer: subscription.stripeCustomerId,
    return_url: `${env.webUrl}/billing`,
  });
  res.json({ data: { url: session.url }, meta: responseMeta(req) });
});

export { isPlan };
export default router;
