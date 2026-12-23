/**
 * Free trial for new live organizations. After the trial ends, a paid plan is
 * required: write requests are blocked and the web app points to billing.
 */
export const LIVE_TRIAL_HOURS = 2;

export type BillingOrg = {
  mode: "demo" | "live";
  subscriptionStatus: "none" | "trialing" | "active" | "past_due" | "canceled";
  trialEndsAt: Date | null;
};

export function trialEndFrom(start = new Date()): Date {
  return new Date(start.getTime() + LIVE_TRIAL_HOURS * 60 * 60 * 1000);
}

/** "active": trial is running, "expired": trial ended without a paid plan, "none": no trial applies. */
export function trialState(org: BillingOrg, now = new Date()): "none" | "active" | "expired" {
  if (org.mode !== "live" || !org.trialEndsAt) return "none";
  if (org.subscriptionStatus === "active" || org.subscriptionStatus === "past_due") return "none";
  return org.trialEndsAt.getTime() > now.getTime() ? "active" : "expired";
}

/** Live organizations without a paid plan lose write access after the trial. */
export function isBillingLocked(org: BillingOrg, now = new Date()): boolean {
  return trialState(org, now) === "expired";
}
