/**
 * Permanent check for Step 6: analytics, Stripe billing and AI reply suggestions.
 *
 * Starts its own backend on port 4197 against the local database from .env, plus one
 * local mock server for the Stripe REST API and the OpenAI chat API. No real payment
 * or AI call happens. Creates and removes a test organization ending in @test.example.
 *
 * Usage: npm run test:billing
 */
import "dotenv/config";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const PORT = Number(process.env.CHECK_BILLING_PORT ?? 4197);
const BASE = `http://localhost:${PORT}`;
const WEBHOOK_SECRET = "whsec_test_secret_0123456789";
const CRON_SECRET = crypto.randomBytes(24).toString("hex");
const prisma = new PrismaClient();

let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("ok  ", name);
  else { failures++; console.log("FAIL", name, extra); }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* --------------------- Mock Stripe + OpenAI HTTP server ------------------- */

const mock = { customers: [], checkouts: [], portals: [], aiRequests: [] };
const mockServer = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    const respond = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const url = req.url ?? "";
    if (req.method === "POST" && url === "/v1/customers") {
      const form = Object.fromEntries(new URLSearchParams(raw));
      mock.customers.push(form);
      return respond(200, { id: "cus_test_001" });
    }
    if (req.method === "POST" && url === "/v1/checkout/sessions") {
      const form = Object.fromEntries(new URLSearchParams(raw));
      mock.checkouts.push(form);
      return respond(200, { id: "cs_test_001", url: "https://checkout.stripe.test/session/cs_test_001" });
    }
    if (req.method === "POST" && url === "/v1/billing_portal/sessions") {
      mock.portals.push(Object.fromEntries(new URLSearchParams(raw)));
      return respond(200, { url: "https://billing.stripe.test/session/bps_test_001" });
    }
    if (req.method === "POST" && url === "/v1/chat/completions") {
      mock.aiRequests.push(JSON.parse(raw));
      return respond(200, { choices: [{ message: { content: "Guten Tag, wir melden uns in Kürze bei Ihnen." } }] });
    }
    respond(404, { error: { message: "mock: unknown route" } });
  });
});
await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
const mockPort = mockServer.address().port;

/* ----------------------------- Backend process ---------------------------- */

const childEnv = { ...process.env };
delete childEnv.DEMO_READ_ONLY;
delete childEnv.ALLOW_REGISTRATION;
Object.assign(childEnv, {
  NODE_ENV: "production",
  PORT: String(PORT),
  JWT_SECRET: crypto.randomBytes(48).toString("hex"),
  STRIPE_SECRET_KEY: "sk_test_mock_key",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_PRICE_STARTER: "price_starter_test",
  STRIPE_PRICE_PROFESSIONAL: "price_pro_test",
  STRIPE_PRICE_BUSINESS: "price_business_test",
  STRIPE_API_BASE_URL: `http://127.0.0.1:${mockPort}`,
  OPENAI_API_KEY: "sk-test-ai-key",
  OPENAI_MODEL: "mock-model",
  OPENAI_API_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
  CRON_SECRET,
  DISABLE_LOCAL_WORKER: "true",
});
const tsxBin = path.join(backendDir, "node_modules", ".bin", "tsx");
const child = spawn(tsxBin, ["src/index.ts"], { cwd: backendDir, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
let childLog = "";
child.stdout.on("data", (chunk) => { childLog += chunk; });
child.stderr.on("data", (chunk) => { childLog += chunk; });
let exited = false;
const exitedPromise = new Promise((resolve) => child.on("exit", () => { exited = true; resolve(); }));
async function stopChild() {
  if (!exited) {
    child.kill("SIGTERM");
    await Promise.race([exitedPromise, sleep(3000)]);
    if (!exited) child.kill("SIGKILL");
  }
}

/* --------------------------------- Helpers -------------------------------- */

async function call(method, pathName, token, body, extraHeaders = {}) {
  const res = await fetch(BASE + pathName, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  if (text) { try { json = JSON.parse(text); } catch { json = text; } }
  return { status: res.status, json, text };
}

const contactIp = () => ({ "X-Forwarded-For": `198.51.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 200) + 10}` });

function stripeSignature(payload, secret = WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000)) {
  const signature = crypto.createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

async function stripeEvent(event) {
  const payload = JSON.stringify(event);
  const res = await fetch(BASE + "/webhooks/stripe", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Stripe-Signature": stripeSignature(payload) },
    body: payload,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, text };
}

/* ---------------------------------- Test ---------------------------------- */

const stamp = Date.now();
const testEmail = `billing-check-${stamp}@test.example`;
const password = "BillingTest123!";
const sensitiveName = "Geheim Kunde";
const sensitivePhone = "+491701234567";
let orgId = null;

try {
  let ready = false;
  for (let i = 0; i < 60 && !exited; i++) {
    try {
      const res = await fetch(BASE + "/health");
      if (res.ok) { ready = true; break; }
    } catch { /* not up yet */ }
    await sleep(500);
  }
  if (!ready) {
    console.error("Backend did not start:\n" + childLog);
    process.exitCode = 1;
  } else {
    const org = await prisma.organization.create({
      data: {
        name: "Billing Test GmbH",
        email: testEmail,
        mode: "live",
        plan: "starter",
        subscriptionStatus: "none",
        locale: "de",
        timezone: "Europe/Berlin",
      },
    });
    orgId = org.id;
    await prisma.user.create({
      data: { organizationId: org.id, name: "Inhaber", email: testEmail, role: "owner", passwordHash: await bcrypt.hash(password, 10), emailVerified: true },
    });
    await prisma.subscription.create({ data: { organizationId: org.id, plan: "starter", status: "none" } });
    const lead = await prisma.lead.create({
      data: {
        organizationId: org.id,
        name: sensitiveName,
        phone: sensitivePhone,
        description: `Bitte um Rückruf unter ${sensitivePhone}, hier ist ${sensitiveName}.`,
        status: "converted",
        isDemo: false,
      },
    });
    const phoneRow = await prisma.phoneNumber.create({
      data: { organizationId: org.id, number: "+493055501997", connectionStatus: "connected", active: true },
    });
    const callRow = await prisma.call.create({
      data: {
        organization: { connect: { id: org.id } },
        phoneNumber: { connect: { id: phoneRow.id } },
        callerNumber: sensitivePhone,
        callerName: sensitiveName,
        status: "missed",
        startedAt: new Date(),
        providerCallId: `CA-billing-${stamp}`,
        isDemo: false,
      },
    });
    await prisma.lead.update({ where: { id: lead.id }, data: { callId: callRow.id } });
    await prisma.message.createMany({
      data: [
        { organizationId: org.id, leadId: lead.id, direction: "inbound", content: `Hallo, hier ist ${sensitiveName}, meine Nummer ${sensitivePhone}.`, status: "received", isDemo: false, createdAt: new Date() },
        { organizationId: org.id, leadId: lead.id, callId: callRow.id, direction: "outbound", content: "Guten Tag, wir melden uns.", status: "delivered", isAutomated: true, isDemo: false, sentAt: new Date(), createdAt: new Date() },
        { organizationId: org.id, leadId: lead.id, direction: "outbound", content: "Test fehlgeschlagen", status: "failed", isAutomated: false, isDemo: false, createdAt: new Date() },
      ],
    });
    await prisma.automation.create({
      data: {
        organizationId: org.id,
        enabled: true,
        status: "active",
        settings: { delaySeconds: 30, duplicatePrevention: true, maxMessagesPerNumberPerDay: 1, quietHours: { enabled: false, start: "20:00", end: "07:00" }, respondOutsideWorkingHours: true },
      },
    });
    await prisma.automationRun.create({
      data: { organizationId: org.id, automationId: (await prisma.automation.findFirstOrThrow({ where: { organizationId: org.id } })).id, callId: callRow.id, leadId: lead.id, idempotencyKey: `${org.id}:${callRow.id}:call.missed`, state: "skipped", reason: "quiet_hours", scheduledAt: new Date(), executedAt: new Date() },
    });

    const login = await call("POST", "/api/v1/auth/login", null, { email: testEmail, password }, contactIp());
    check("owner login 200", login.status === 200, login.text.slice(0, 200));
    const token = login.json?.data?.accessToken;
    const me = await call("GET", "/api/v1/auth/me", token);
    check("/auth/me exposes features", me.status === 200 && me.json?.data?.features?.ai === true && me.json?.data?.features?.billing === true, JSON.stringify(me.json?.data?.features));

    /* ------------------------------ Analytics ------------------------------ */
    const analytics = await call("GET", "/api/v1/analytics/overview", token);
    const a = analytics.json?.data;
    check("analytics overview 200", analytics.status === 200 && Boolean(a?.totals));
    check("analytics counts leads/calls/missed", a?.totals?.leads === 1 && a?.totals?.calls === 1 && a?.totals?.missedCalls === 1 && a?.totals?.answeredCalls === 0, JSON.stringify(a?.totals));
    check("analytics conversion and SMS totals", a?.totals?.convertedLeads === 1 && a?.totals?.conversionRate === 100 && a?.totals?.smsOutbound === 2 && a?.totals?.smsDelivered === 1 && a?.totals?.smsFailed === 1 && a?.totals?.smsAutomated === 1 && a?.totals?.smsInbound === 1, JSON.stringify(a?.totals));
    check("analytics avg response seconds computed", typeof a?.totals?.avgResponseSeconds === "number" && a.totals.avgResponseSeconds >= 0, String(a?.totals?.avgResponseSeconds));
    check("analytics daily series has 30 days", Array.isArray(a?.daily) && a.daily.length === 30 && a.daily.some((d) => d.leads === 1 && d.calls === 1 && d.missed === 1));
    check("analytics lead status distribution", a?.leadsByStatus?.some((x) => x.status === "converted" && x.count === 1));
    check("analytics automation runs and skip reasons", a?.automationRuns?.some((x) => x.state === "skipped" && x.count === 1) && a?.skipReasons?.some((x) => x.reason === "quiet_hours" && x.count === 1));
    const badRange = await call("GET", "/api/v1/analytics/overview?from=2026-12-31&to=2026-12-01", token);
    check("analytics invalid range -> 400", badRange.status === 400);

    /* ------------------------------- Billing ------------------------------- */
    const billing = await call("GET", "/api/v1/billing", token);
    const b = billing.json?.data;
    check("billing overview 200", billing.status === 200 && b?.plan === "starter" && b?.providerConfigured === true && b?.plans?.length === 3);
    check("billing usage and limits", b?.usage?.members === 1 && b?.usage?.phoneNumbers === 1 && b?.usage?.automations === 1 && b?.limits?.members === 3 && b?.usage?.smsSent === 0, JSON.stringify({ u: b?.usage, l: b?.limits }));

    const demoLogin = await call("POST", "/api/v1/auth/login", null, { email: "owner@demo.missedlead.de", password: "Demo1234!" }, contactIp());
    check("demo login 200", demoLogin.status === 200, demoLogin.text.slice(0, 160));
    const demoCheckout = await call("POST", "/api/v1/billing/checkout", demoLogin.json?.data?.accessToken, { plan: "professional" }, contactIp());
    check("demo checkout -> 402 PAYMENT_NOT_AVAILABLE", demoCheckout.status === 402 && demoCheckout.json?.error?.code === "PAYMENT_NOT_AVAILABLE", demoCheckout.text.slice(0, 160));

    const checkout = await call("POST", "/api/v1/billing/checkout", token, { plan: "professional" }, contactIp());
    check("live checkout returns Stripe URL", checkout.status === 200 && checkout.json?.data?.url === "https://checkout.stripe.test/session/cs_test_001", checkout.text.slice(0, 160));
    check("Stripe customer created once and session uses configured price", mock.customers.length === 1 && mock.checkouts.length === 1 && mock.checkouts[0]["line_items[0][price]"] === "price_pro_test" && mock.checkouts[0].customer === "cus_test_001", JSON.stringify(mock.checkouts[0]));
    check("checkout metadata carries organization and plan", mock.checkouts[0]?.["subscription_data[metadata][organizationId]"] === org.id && mock.checkouts[0]?.["subscription_data[metadata][plan]"] === "professional");

    // Stripe webhook: invalid signature is rejected.
    const badSignature = await call("POST", "/webhooks/stripe", null, null, { "Content-Type": "application/json", "Stripe-Signature": "t=1,v1=deadbeef" });
    check("stripe webhook invalid signature -> 400", badSignature.status === 400);

    const checkoutEvent = {
      id: `evt-checkout-${stamp}`,
      type: "checkout.session.completed",
      data: { object: { id: "cs_test_001", customer: "cus_test_001", subscription: "sub_test_001", client_reference_id: org.id, metadata: { plan: "professional", organizationId: org.id } } },
    };
    const completed = await stripeEvent(checkoutEvent);
    check("stripe checkout.session.completed -> 200", completed.status === 200 && completed.json?.received === true, completed.text.slice(0, 160));
    const orgAfterCheckout = await prisma.organization.findUnique({ where: { id: org.id } });
    const subAfterCheckout = await prisma.subscription.findUnique({ where: { organizationId: org.id } });
    check("organization upgraded to professional active", orgAfterCheckout?.plan === "professional" && orgAfterCheckout?.subscriptionStatus === "active");
    check("subscription links Stripe ids", subAfterCheckout?.stripeCustomerId === "cus_test_001" && subAfterCheckout?.stripeSubscriptionId === "sub_test_001");
    const duplicate = await stripeEvent(checkoutEvent);
    check("duplicate Stripe event acknowledged without changes", duplicate.status === 200 && duplicate.json?.duplicate === true && (await prisma.organization.findUnique({ where: { id: org.id } }))?.plan === "professional");

    const periodEnd = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
    const updated = await stripeEvent({
      id: `evt-updated-${stamp}`,
      type: "customer.subscription.updated",
      data: { object: { id: "sub_test_001", customer: "cus_test_001", status: "active", current_period_end: periodEnd, cancel_at_period_end: true, items: { data: [{ price: { id: "price_pro_test" } }] }, metadata: { organizationId: org.id, plan: "professional" } } },
    });
    const subUpdated = await prisma.subscription.findUnique({ where: { organizationId: org.id } });
    check("subscription.updated syncs period end and cancel flag", updated.status === 200 && subUpdated?.cancelAtPeriodEnd === true && subUpdated?.currentPeriodEnd?.getTime() === periodEnd * 1000, JSON.stringify(subUpdated));

    const portal = await call("POST", "/api/v1/billing/portal", token, {}, contactIp());
    check("billing portal returns Stripe URL", portal.status === 200 && portal.json?.data?.url === "https://billing.stripe.test/session/bps_test_001" && mock.portals[0]?.customer === "cus_test_001", portal.text.slice(0, 160));

    const deleted = await stripeEvent({
      id: `evt-deleted-${stamp}`,
      type: "customer.subscription.deleted",
      data: { object: { id: "sub_test_001", customer: "cus_test_001", status: "canceled", metadata: { organizationId: org.id } } },
    });
    const orgCanceled = await prisma.organization.findUnique({ where: { id: org.id } });
    check("subscription.deleted sets organization canceled", deleted.status === 200 && orgCanceled?.subscriptionStatus === "canceled");

    /* -------------------------------- AI ---------------------------------- */
    const ai = await call("POST", `/api/v1/leads/${lead.id}/suggest-reply`, token, {}, contactIp());
    check("AI suggestion 200 with disclaimer", ai.status === 200 && ai.json?.data?.suggestion === "Guten Tag, wir melden uns in Kürze bei Ihnen." && ai.json?.data?.disclaimer === "KI-Vorschlag – nicht geprüft", ai.text.slice(0, 200));
    const leadAfterAi = await prisma.lead.findUnique({ where: { id: lead.id } });
    check("AI suggestion stored separately on the lead", leadAfterAi?.aiSuggestedAction === "Guten Tag, wir melden uns in Kürze bei Ihnen." && Boolean(leadAfterAi?.aiGeneratedAt));
    const aiPayload = JSON.stringify(mock.aiRequests[0] ?? {});
    check("AI request redacts phone numbers, names and omits them", !aiPayload.includes(sensitivePhone) && !aiPayload.includes("491701234567") && !aiPayload.includes(sensitiveName) && aiPayload.includes("[Rufnummer]") && aiPayload.includes("[Name]"), aiPayload.slice(0, 400));
    check("AI request uses configured model and system instruction", mock.aiRequests[0]?.model === "mock-model" && mock.aiRequests[0]?.messages?.[0]?.role === "system");

    console.log(failures === 0 ? "\nALL BILLING/AI CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
    process.exitCode = failures === 0 ? 0 : 1;
  }
} finally {
  await stopChild();
  mockServer.close();
  if (orgId) await prisma.organization.deleteMany({ where: { id: orgId } });
  if (orgId) await prisma.webhookEvent.deleteMany({ where: { eventKey: { contains: `evt-checkout-${stamp}` } } });
  await prisma.webhookEvent.deleteMany({ where: { eventKey: { in: [`stripe:evt-checkout-${stamp}`, `stripe:evt-updated-${stamp}`, `stripe:evt-deleted-${stamp}`] } } });
  await prisma.$disconnect();
}
