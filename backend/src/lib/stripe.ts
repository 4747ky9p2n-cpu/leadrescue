/**
 * Stripe helpers: plan catalog, REST calls without SDK and webhook signature check.
 * Nothing is charged when STRIPE_SECRET_KEY is missing.
 */
import crypto from "node:crypto";
import type { Plan } from "@prisma/client";
import { env } from "../config/env.js";

export const PLAN_CATALOG: Record<Plan, { name: string; priceEur: number; limits: { members: number; phoneNumbers: number; automations: number } }> = {
  starter: { name: "Starter", priceEur: 29, limits: { members: 3, phoneNumbers: 1, automations: 1 } },
  professional: { name: "Professional", priceEur: 59, limits: { members: 10, phoneNumbers: 3, automations: 3 } },
  business: { name: "Business", priceEur: 99, limits: { members: 50, phoneNumbers: 10, automations: 10 } },
};

export function isPlan(value: unknown): value is Plan {
  return value === "starter" || value === "professional" || value === "business";
}

export function priceIdForPlan(plan: Plan): string {
  if (plan === "starter") return env.stripePriceStarter;
  if (plan === "professional") return env.stripePriceProfessional;
  return env.stripePriceBusiness;
}

export function planForPriceId(priceId: string | undefined | null): Plan | null {
  if (!priceId) return null;
  if (priceId === env.stripePriceStarter) return "starter";
  if (priceId === env.stripePriceProfessional) return "professional";
  if (priceId === env.stripePriceBusiness) return "business";
  return null;
}

/** Minimal Stripe REST call. Params use Stripe bracket notation, e.g. "line_items[0][price]". */
export async function stripeRequest<T = unknown>(method: "GET" | "POST", path: string, params?: Record<string, string>): Promise<T> {
  if (!env.stripeSecretKey) throw new Error("Stripe is not configured.");
  const query = params && method === "GET" ? `?${new URLSearchParams(params).toString()}` : "";
  const res = await fetch(`${env.stripeApiBase}${path}${query}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.stripeSecretKey}`,
      ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: method === "POST" ? new URLSearchParams(params ?? {}).toString() : undefined,
  });
  const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  if (!res.ok) {
    throw new Error(`Stripe request failed (${res.status}): ${json?.error?.message ?? "unknown error"}`);
  }
  return json as T;
}

/** Verifies the Stripe-Signature header (t=…,v1=…): HMAC-SHA256 over "timestamp.payload". */
export function verifyStripeSignature(payload: Buffer, header: string | undefined, secret: string, toleranceSeconds = 300): boolean {
  if (!header || !secret) return false;
  let timestamp = "";
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, value] = part.split("=", 2);
    if (key === "t") timestamp = value ?? "";
    else if (key === "v1" && value) signatures.push(value);
  }
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > toleranceSeconds) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${timestamp}.`).update(payload).digest("hex");
  const wanted = Buffer.from(expected, "utf8");
  return signatures.some((signature) => {
    const given = Buffer.from(signature, "utf8");
    return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
  });
}
