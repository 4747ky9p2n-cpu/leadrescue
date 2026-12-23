/**
 * Permanent check for the trial/request features:
 * - one free trial per business (second organization of the same domain gets none)
 * - expired trial blocks writes with 402 TRIAL_EXPIRED (billing stays reachable)
 * - Google OAuth callback stores the refresh token encrypted and syncs mails
 * - customer requests can be listed, assigned and their status changed
 *
 * Starts its own backend on port 4196 against the local database from .env, plus one
 * local mock server for Google, Gmail, Stripe and OpenAI. No real external call happens.
 * Creates and removes test organizations ending in @<domain>.test.example.
 *
 * Usage: npm run test:trial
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
const PORT = Number(process.env.CHECK_TRIAL_PORT ?? 4196);
const BASE = `http://localhost:${PORT}`;
const WEB_URL = "http://localhost:3000";
const prisma = new PrismaClient();

let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("ok  ", name);
  else { failures++; console.log("FAIL", name, extra); }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------- Mock Google / Gmail / Stripe / OpenAI ---------------- */

const GOOGLE_REFRESH = "1//mock-refresh-secret-0123456789";
const MAIL_BODY =
  "Guten Tag, ich bin Max Kunde. Wir brauchen ein Angebot für eine neue Heizung. " +
  "Bitte unter kunde@kunde.example oder +491701234501 melden.";
const mock = { tokenRequests: [], stripeCheckouts: [], aiRequests: [], gmailCalls: [], emails: [] };
const mockServer = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    const respond = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const url = req.url ?? "";
    if (req.method === "POST" && url === "/oauth/token") {
      const form = Object.fromEntries(new URLSearchParams(raw));
      mock.tokenRequests.push(form);
      if (form.grant_type === "authorization_code" && form.code === "test-auth-code" && form.client_secret === "test-google-secret") {
        const payload = Buffer.from(JSON.stringify({ email: "inbox@firma.example" })).toString("base64url");
        return respond(200, {
          access_token: "ya29.mock-access",
          refresh_token: GOOGLE_REFRESH,
          id_token: `eyJhbGciOiJub25lIn0.${payload}.sig`,
          token_type: "Bearer",
          expires_in: 3600,
        });
      }
      if (form.grant_type === "refresh_token" && form.refresh_token === GOOGLE_REFRESH) {
        return respond(200, { access_token: "ya29.mock-access", expires_in: 3600 });
      }
      return respond(400, { error: "invalid_grant" });
    }
    if (req.method === "GET" && url === "/openid/v1/userinfo") {
      return respond(200, { email: "inbox@firma.example" });
    }
    if (req.method === "GET" && url.startsWith("/gmail/v1/users/me/messages?")) {
      mock.gmailCalls.push(url);
      return respond(200, { messages: [{ id: "msg-trial-1" }] });
    }
    if (req.method === "GET" && url.startsWith("/gmail/v1/users/me/messages/msg-trial-1")) {
      return respond(200, {
        id: "msg-trial-1",
        internalDate: String(Date.now()),
        snippet: MAIL_BODY.slice(0, 80),
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: "Max Kunde <kunde@kunde.example>" },
            { name: "Subject", value: "Angebot Heizung" },
          ],
          body: { data: Buffer.from(MAIL_BODY, "utf8").toString("base64url") },
        },
      });
    }
    if (req.method === "POST" && url === "/v1/chat/completions") {
      mock.aiRequests.push(JSON.parse(raw));
      return respond(200, {
        choices: [{ message: { content: JSON.stringify({ summary: "Kunde möchte ein Angebot für eine neue Heizung.", category: "offer", priority: 3 }) } }],
      });
    }
    if (req.method === "POST" && url === "/emails") {
      const payload = JSON.parse(raw);
      mock.emails.push(payload);
      return respond(200, { id: `email_${mock.emails.length}` });
    }
    if (req.method === "POST" && url === "/v1/customers") {
      return respond(200, { id: "cus_trial_test" });
    }
    if (req.method === "POST" && url === "/v1/checkout/sessions") {
      mock.stripeCheckouts.push(Object.fromEntries(new URLSearchParams(raw)));
      return respond(200, { id: "cs_trial_test", url: "https://checkout.stripe.test/session/cs_trial_test" });
    }
    respond(404, { error: { message: "mock: unknown route " + url } });
  });
});
await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
const mockPort = mockServer.address().port;

/* ----------------------------- Backend process ---------------------------- */

const TOKEN_KEY = crypto.randomBytes(32).toString("hex");
const CRON_SECRET = crypto.randomBytes(24).toString("hex");
const REDIRECT_URI = `${BASE}/api/v1/integrations/google/callback`;
const childEnv = { ...process.env };
delete childEnv.DEMO_READ_ONLY;
delete childEnv.ALLOW_REGISTRATION;
Object.assign(childEnv, {
  NODE_ENV: "production",
  PORT: String(PORT),
  JWT_SECRET: crypto.randomBytes(48).toString("hex"),
  WEB_BASE_URL: WEB_URL,
  WEBHOOK_BASE_URL: BASE,
  DEMO_READ_ONLY: "true",
  STRIPE_SECRET_KEY: "sk_test_mock_key",
  STRIPE_PRICE_STARTER: "price_starter_test",
  STRIPE_PRICE_PROFESSIONAL: "price_pro_test",
  STRIPE_PRICE_BUSINESS: "price_business_test",
  STRIPE_API_BASE_URL: `http://127.0.0.1:${mockPort}`,
  OPENAI_API_KEY: "sk-test-ai-key",
  OPENAI_MODEL: "mock-model",
  OPENAI_API_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
  GOOGLE_CLIENT_ID: "test-google-client",
  GOOGLE_CLIENT_SECRET: "test-google-secret",
  GOOGLE_REDIRECT_URI: REDIRECT_URI,
  GOOGLE_AUTH_BASE_URL: `http://127.0.0.1:${mockPort}/auth`,
  GOOGLE_OAUTH_BASE_URL: `http://127.0.0.1:${mockPort}/oauth`,
  GOOGLE_OPENID_BASE_URL: `http://127.0.0.1:${mockPort}/openid`,
  GOOGLE_API_BASE_URL: `http://127.0.0.1:${mockPort}`,
  TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
  RESEND_API_KEY: "re_test_mock_key",
  RESEND_API_BASE_URL: `http://127.0.0.1:${mockPort}`,
  EMAIL_FROM: "MissedLead <test@missedlead.test>",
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

async function call(method, pathName, token, body) {
  const res = await fetch(BASE + pathName, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  if (text) { try { json = JSON.parse(text); } catch { json = text; } }
  return { status: res.status, json, text };
}

async function callCron() {
  const res = await fetch(BASE + "/api/v1/internal/cron", { method: "POST", headers: { "X-Cron-Secret": CRON_SECRET } });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, text };
}

async function createOrgInvite(email) {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  await prisma.invite.create({
    data: { kind: "organization", email, role: "owner", tokenHash, expiresAt: new Date(Date.now() + 3600_000) },
  });
  return token;
}

/* ---------------------------------- Test ---------------------------------- */

const stamp = Date.now();
const businessDomain = `trial-${stamp}.test.example`;
const email1 = `owner@${businessDomain}`;
const email2 = `chef@${businessDomain}`;
const emails = [email1, email2];
const password = "TrialTest123!";
const orgIds = [];
const claimKeys = [];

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
    /* ---------------------- 1. One free trial per business ---------------------- */
    const token1Invite = await createOrgInvite(email1);
    const first = await call("POST", `/api/v1/auth/invites/${token1Invite}/accept`, null, {
      name: "Inhaber Eins", password, organizationName: "Trial Test GmbH", locale: "de", timezone: "Europe/Berlin",
    });
    check("first org invite accepted (201)", first.status === 201, first.text.slice(0, 200));
    const org1 = first.json?.data?.organization;
    const token1 = first.json?.data?.accessToken;
    if (org1?.id) orgIds.push(org1.id);
    check("first org gets an active 2-hour trial", org1?.trialActive === true && org1?.billingRequired === false && org1?.subscriptionStatus === "trialing", JSON.stringify(org1));
    const firstTrialEnd = org1?.trialEndsAt ? new Date(org1.trialEndsAt).getTime() : 0;
    check("trial ends about 2 hours from now", firstTrialEnd > Date.now() + 110 * 60_000 && firstTrialEnd < Date.now() + 130 * 60_000, String(org1?.trialEndsAt));
    const domainClaimKey = `domain:${businessDomain}`;
    claimKeys.push(domainClaimKey);
    const claimsAfterFirst = await prisma.trialClaim.findMany({ where: { key: domainClaimKey } });
    check("trial claim stored for the business domain", claimsAfterFirst.length === 1 && claimsAfterFirst[0].organizationId === org1?.id, JSON.stringify(claimsAfterFirst));

    const token2Invite = await createOrgInvite(email2);
    const second = await call("POST", `/api/v1/auth/invites/${token2Invite}/accept`, null, {
      name: "Inhaber Zwei", password, organizationName: "Trial Test Zweit GmbH", locale: "de", timezone: "Europe/Berlin",
    });
    check("second org of the same business accepted (201)", second.status === 201, second.text.slice(0, 200));
    const org2 = second.json?.data?.organization;
    const token2 = second.json?.data?.accessToken;
    if (org2?.id) orgIds.push(org2.id);
    check("second org gets NO trial and must book a plan", org2?.trialActive === false && org2?.billingRequired === true && org2?.subscriptionStatus === "trialing", JSON.stringify(org2));
    check("second org trial end is in the past", Boolean(org2?.trialEndsAt) && new Date(org2.trialEndsAt).getTime() <= Date.now(), String(org2?.trialEndsAt));
    const claimsAfterSecond = await prisma.trialClaim.findMany({ where: { key: domainClaimKey } });
    check("still only one trial claim for the business", claimsAfterSecond.length === 1 && [org1?.id, org2?.id].includes(claimsAfterSecond[0].organizationId), JSON.stringify(claimsAfterSecond));

    /* --------------------- 2. Expired trial blocks writes --------------------- */
    const me2 = await call("GET", "/api/v1/auth/me", token2);
    check("/auth/me reports billingRequired for expired trial", me2.status === 200 && me2.json?.data?.organization?.billingRequired === true && me2.json?.data?.organization?.trialActive === false, JSON.stringify(me2.json?.data?.organization));
    const billing2 = await call("GET", "/api/v1/billing", token2);
    check("billing GET still works and reports trialExpired", billing2.status === 200 && billing2.json?.data?.trialExpired === true && billing2.json?.data?.trialActive === false, billing2.text.slice(0, 200));
    const readLeads = await call("GET", "/api/v1/leads", token2);
    check("reading stays allowed during expired trial", readLeads.status === 200, readLeads.text.slice(0, 160));
    const blockedLead = await call("POST", "/api/v1/leads", token2, { phone: "+491701234599", name: "Blockiert" });
    check("expired trial blocks writes with 402 TRIAL_EXPIRED", blockedLead.status === 402 && blockedLead.json?.error?.code === "TRIAL_EXPIRED", blockedLead.text.slice(0, 200));
    const blockedTeam = await call("POST", "/api/v1/team/invites", token2, { email: `team@${businessDomain}`, role: "employee" });
    check("expired trial blocks team invites with TRIAL_EXPIRED", blockedTeam.status === 402 && blockedTeam.json?.error?.code === "TRIAL_EXPIRED", blockedTeam.text.slice(0, 200));
    const checkout2 = await call("POST", "/api/v1/billing/checkout", token2, { plan: "starter" });
    check("checkout stays reachable during expired trial", checkout2.status === 200 && checkout2.json?.data?.url === "https://checkout.stripe.test/session/cs_trial_test", checkout2.text.slice(0, 200));

    /* -------- 3. Google connect: encrypted refresh token + mail sync ---------- */
    const integrationsBefore = await call("GET", "/api/v1/integrations", token1);
    check("integrations reports Google configured but not connected", integrationsBefore.status === 200 && integrationsBefore.json?.data?.google?.configured === true && integrationsBefore.json?.data?.google?.connected === false, integrationsBefore.text.slice(0, 200));

    const connect = await call("POST", "/api/v1/integrations/google/connect", token1, {});
    const authUrl = connect.json?.data?.url;
    check("google connect returns an OAuth URL with signed state", connect.status === 200 && typeof authUrl === "string" && authUrl.startsWith(`http://127.0.0.1:${mockPort}/auth/o/oauth2/v2/auth?`), String(authUrl));
    const authParams = new URL(authUrl).searchParams;
    check("OAuth URL requests read-only Gmail scope and redirect URI", authParams.get("scope") === "https://www.googleapis.com/auth/gmail.readonly openid email" && authParams.get("redirect_uri") === REDIRECT_URI && authParams.get("access_type") === "offline", String(authUrl));

    const denied = await call("POST", "/api/v1/integrations/google/connect", token2, {});
    check("connect is rejected in expired trial (TRIAL_EXPIRED)", denied.status === 402 && denied.json?.error?.code === "TRIAL_EXPIRED", denied.text.slice(0, 200));

    const callbackRes = await fetch(`${BASE}/api/v1/integrations/google/callback?code=test-auth-code&state=${encodeURIComponent(authParams.get("state") ?? "")}`, { redirect: "manual" });
    check("google callback redirects back to the app", callbackRes.status === 302 && callbackRes.headers.get("location") === `${WEB_URL}/requests?google=connected`, `${callbackRes.status} ${callbackRes.headers.get("location")}`);

    const integration = await prisma.integration.findUnique({ where: { organizationId_provider: { organizationId: org1?.id, provider: "google" } } });
    check("integration stored with Google account email", integration?.accountEmail === "inbox@firma.example", JSON.stringify(integration && { email: integration.accountEmail }));
    check("refresh token is stored encrypted (AES-256-GCM v1)", Boolean(integration?.refreshToken) && integration.refreshToken.startsWith("v1:") && !integration.refreshToken.includes(GOOGLE_REFRESH) && !integration.refreshToken.includes("refresh-secret") && integration.refreshToken.split(":").length === 4, String(integration?.refreshToken).slice(0, 24));
    check("plaintext refresh token does not appear anywhere in the stored row", !JSON.stringify(integration).includes(GOOGLE_REFRESH));
    const integrationsAfter = await call("GET", "/api/v1/integrations", token1);
    check("integrations reports connected after callback", integrationsAfter.status === 200 && integrationsAfter.json?.data?.google?.connected === true && integrationsAfter.json?.data?.google?.accountEmail === "inbox@firma.example", integrationsAfter.text.slice(0, 200));

    mock.tokenRequests.length = 0;
    mock.aiRequests.length = 0;
    const sync = await call("POST", "/api/v1/integrations/google/sync", token1, {});
    check("google sync creates one analyzed request", sync.status === 200 && sync.json?.data?.fetched === 1 && sync.json?.data?.created === 1 && sync.json?.data?.analyzed === 1, sync.text.slice(0, 200));
    check("sync decrypts the stored token and sends the plain refresh token to Google", mock.tokenRequests.some((r) => r.grant_type === "refresh_token" && r.refresh_token === GOOGLE_REFRESH), JSON.stringify(mock.tokenRequests.map((r) => ({ grant: r.grant_type, ok: r.refresh_token === GOOGLE_REFRESH }))));
    check("Gmail list query only looks at the inbox of the last 7 days", mock.gmailCalls.some((u) => decodeURIComponent(u).includes("in:inbox") && decodeURIComponent(u).includes("newer_than:7d")), String(mock.gmailCalls[0]));
    const aiPayload = JSON.stringify(mock.aiRequests[0] ?? {});
    check("AI request redacts e-mail and phone number from the mail", mock.aiRequests.length === 1 && !aiPayload.includes("kunde@kunde.example") && !aiPayload.includes("491701234501") && aiPayload.includes("[E-Mail]") && aiPayload.includes("[Rufnummer]"), aiPayload.slice(0, 300));

    const syncAgain = await call("POST", "/api/v1/integrations/google/sync", token1, {});
    check("second sync does not duplicate the same mail", syncAgain.status === 200 && syncAgain.json?.data?.created === 0, syncAgain.text.slice(0, 200));

    /* ------------------- 4. Requests: listing, assignment, status ------------- */
    const list1 = await call("GET", "/api/v1/requests", token1);
    const request = list1.json?.data?.[0];
    check("owner sees the summarized request", list1.status === 200 && list1.json?.data?.length === 1, list1.text.slice(0, 200));
    check("request carries AI summary, category and priority", request?.summary === "Kunde möchte ein Angebot für eine neue Heizung." && request?.category === "offer" && request?.priority === 3 && Boolean(request?.aiGeneratedAt), JSON.stringify(request && { s: request.summary, c: request.category, p: request.priority }));
    check("request stores sender, subject and status new", request?.fromAddress === "kunde@kunde.example" && request?.fromName === "Max Kunde" && request?.subject === "Angebot Heizung" && request?.status === "new" && request?.assignedUserId === null, JSON.stringify(request && { a: request.fromAddress, s: request.subject, st: request.status }));

    const empPassword = "EmployeeTest123!";
    const empHash = await bcrypt.hash(empPassword, 10);
    const emp1 = await prisma.user.create({ data: { organizationId: org1.id, name: "Mitarbeiter Eins", email: `emp1@${businessDomain}`, role: "employee", passwordHash: empHash, emailVerified: true } });
    const emp2 = await prisma.user.create({ data: { organizationId: org1.id, name: "Mitarbeiter Zwei", email: `emp2@${businessDomain}`, role: "employee", passwordHash: empHash, emailVerified: true } });
    emails.push(emp1.email, emp2.email);
    const loginEmp1 = await call("POST", "/api/v1/auth/login", null, { email: emp1.email, password: empPassword });
    const loginEmp2 = await call("POST", "/api/v1/auth/login", null, { email: emp2.email, password: empPassword });
    const emp1Token = loginEmp1.json?.data?.accessToken;
    const emp2Token = loginEmp2.json?.data?.accessToken;
    check("employees can log in", Boolean(emp1Token) && Boolean(emp2Token));

    const unassignedView = await call("GET", "/api/v1/requests", emp1Token);
    check("employees do not see unassigned requests", unassignedView.status === 200 && unassignedView.json?.data?.length === 0, unassignedView.text.slice(0, 160));

    const assign = await call("PATCH", `/api/v1/requests/${request.id}`, token1, { assignedUserId: emp1.id });
    check("owner assigns the request to an employee", assign.status === 200 && assign.json?.data?.assignedUserId === emp1.id && assign.json?.data?.assignedUser?.name === "Mitarbeiter Eins", assign.text.slice(0, 200));

    const emp1View = await call("GET", "/api/v1/requests", emp1Token);
    const emp2View = await call("GET", "/api/v1/requests", emp2Token);
    check("assigned employee sees the request, other employee does not", emp1View.json?.data?.length === 1 && emp2View.json?.data?.length === 0, `${emp1View.json?.data?.length}/${emp2View.json?.data?.length}`);

    const statusChange = await call("PATCH", `/api/v1/requests/${request.id}`, emp1Token, { status: "in_progress" });
    check("assigned employee changes the status", statusChange.status === 200 && statusChange.json?.data?.status === "in_progress", statusChange.text.slice(0, 200));
    const doneChange = await call("PATCH", `/api/v1/requests/${request.id}`, emp1Token, { status: "done" });
    check("assigned employee sets the status to done", doneChange.status === 200 && doneChange.json?.data?.status === "done", doneChange.text.slice(0, 200));

    const empAssign = await call("PATCH", `/api/v1/requests/${request.id}`, emp1Token, { assignedUserId: emp2.id });
    check("employee cannot reassign a request (403)", empAssign.status === 403 && empAssign.json?.error?.code === "FORBIDDEN", empAssign.text.slice(0, 200));
    const emp2Edit = await call("PATCH", `/api/v1/requests/${request.id}`, emp2Token, { status: "new" });
    check("other employee cannot edit the request (403)", emp2Edit.status === 403, emp2Edit.text.slice(0, 200));

    const otherDomain = `other-${stamp}.test.example`;
    const otherEmail = `owner@${otherDomain}`;
    emails.push(otherEmail);
    claimKeys.push(`domain:${otherDomain}`);
    const token3Invite = await createOrgInvite(otherEmail);
    const third = await call("POST", `/api/v1/auth/invites/${token3Invite}/accept`, null, {
      name: "Inhaber Drei", password, organizationName: "Anderer Betrieb GmbH", locale: "de", timezone: "Europe/Berlin",
    });
    const token3 = third.json?.data?.accessToken;
    if (third.json?.data?.organization?.id) orgIds.push(third.json.data.organization.id);
    check("third org in another business domain gets its own trial", third.status === 201 && third.json?.data?.organization?.trialActive === true, third.text.slice(0, 160));
    const crossTenantList = await call("GET", "/api/v1/requests", token3);
    const crossTenantPatch = await call("PATCH", `/api/v1/requests/${request.id}`, token3, { status: "done" });
    check("other organization cannot see or edit the request", crossTenantList.status === 200 && crossTenantList.json?.data?.length === 0 && crossTenantPatch.status === 404, `${crossTenantList.status}/${crossTenantPatch.status}`);
    const crossTenantExpired = await call("PATCH", `/api/v1/requests/${request.id}`, token2, { status: "done" });
    check("expired trial blocks request edits with TRIAL_EXPIRED", crossTenantExpired.status === 402 && crossTenantExpired.json?.error?.code === "TRIAL_EXPIRED", crossTenantExpired.text.slice(0, 200));

    const unassign = await call("PATCH", `/api/v1/requests/${request.id}`, token1, { assignedUserId: null, status: "new" });
    check("owner can unassign and reset the status", unassign.status === 200 && unassign.json?.data?.assignedUserId === null && unassign.json?.data?.status === "new", unassign.text.slice(0, 200));
    const emp1ViewAfter = await call("GET", "/api/v1/requests", emp1Token);
    check("unassigned request disappears for the employee again", emp1ViewAfter.json?.data?.length === 0);

    const badStatus = await call("PATCH", `/api/v1/requests/${request.id}`, token1, { status: "unknown" });
    check("invalid status is rejected (400)", badStatus.status === 400, badStatus.text.slice(0, 160));
    const unknownMember = await call("PATCH", `/api/v1/requests/${request.id}`, token1, { assignedUserId: crypto.randomUUID() });
    check("assigning an unknown team member is rejected (400)", unknownMember.status === 400, unknownMember.text.slice(0, 160));

    /* ------ 4b. Scheduler cron triggers the Google sync automatically --------- */
    await prisma.integration.update({
      where: { organizationId_provider: { organizationId: org1.id, provider: "google" } },
      data: { lastSyncedAt: null },
    });
    const gmailBefore = mock.gmailCalls.length;
    const cronGoogle = await callCron();
    const integrationAfterCron = await prisma.integration.findUnique({
      where: { organizationId_provider: { organizationId: org1.id, provider: "google" } },
      select: { lastSyncedAt: true },
    });
    check("scheduler cron syncs connected Google inbox automatically", cronGoogle.status === 200 && cronGoogle.json?.meta?.google?.synced === 1 && cronGoogle.json?.meta?.google?.failed === 0 && mock.gmailCalls.length > gmailBefore && Boolean(integrationAfterCron?.lastSyncedAt), `${cronGoogle.status} ${JSON.stringify(cronGoogle.json?.meta)} gmailCalls=${mock.gmailCalls.length}/${gmailBefore}`);
    check("cron run before the reminder window sends no reminder", cronGoogle.json?.meta?.trialReminders?.sent === 0 && mock.emails.length === 0, JSON.stringify(cronGoogle.json?.meta?.trialReminders));

    const disconnect = await call("DELETE", "/api/v1/integrations/google", token1);
    const integrationAfterDelete = await prisma.integration.findUnique({ where: { organizationId_provider: { organizationId: org1.id, provider: "google" } } });
    check("disconnect removes the stored Google tokens", disconnect.status === 204 && integrationAfterDelete === null, `${disconnect.status}`);

    /* ------------- 5. Trial reminder e-mail 30 minutes before the end ---------- */
    const org3Id = third.json?.data?.organization?.id;
    await prisma.organization.update({ where: { id: org3Id }, data: { trialEndsAt: new Date(Date.now() + 20 * 60_000) } });
    mock.emails.length = 0;
    const cron1 = await callCron();
    check("cron sends one trial reminder within the last 30 minutes", cron1.status === 200 && cron1.json?.meta?.trialReminders?.sent === 1 && mock.emails.length === 1, `${cron1.status} ${JSON.stringify(cron1.json?.meta)} / ${mock.emails.length}`);
    const reminder = mock.emails[0];
    check("reminder goes to the owner with a 30-minute subject", reminder?.to?.length === 1 && reminder.to[0] === otherEmail && /30 Minuten/.test(reminder?.subject ?? ""), JSON.stringify({ to: reminder?.to, subject: reminder?.subject }));
    check("reminder links to billing and names the organization", typeof reminder?.text === "string" && reminder.text.includes(`${WEB_URL}/billing`) && reminder.text.includes("Anderer Betrieb GmbH") && reminder.text.includes("gesperrt"), String(reminder?.text).slice(0, 200));
    check("owner with trial longer than 30 minutes gets no reminder", !mock.emails.some((mail) => mail.to?.includes(email1)));
    const org3After = await prisma.organization.findUnique({ where: { id: org3Id } });
    check("reminder is marked as sent", Boolean(org3After?.trialReminderSentAt));
    const cron2 = await callCron();
    check("second cron run does not send the reminder again", cron2.status === 200 && cron2.json?.meta?.trialReminders?.sent === 0 && mock.emails.length === 1, `${JSON.stringify(cron2.json?.meta)} / ${mock.emails.length}`);

    console.log(failures === 0 ? "\nALL TRIAL/REQUEST CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
    process.exitCode = failures === 0 ? 0 : 1;
  }
} finally {
  await stopChild();
  mockServer.close();
  if (orgIds.length > 0) await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  if (claimKeys.length > 0) await prisma.trialClaim.deleteMany({ where: { key: { in: claimKeys } } });
  await prisma.invite.deleteMany({ where: { email: { in: emails } } });
  await prisma.$disconnect();
}
