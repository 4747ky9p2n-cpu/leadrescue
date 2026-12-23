/**
 * Permanent check for Twilio webhooks, manual SMS and the missed-call automation.
 *
 * Starts its own backend (production mode, local worker off) against the local database
 * from .env, plus a local mock of the Twilio REST API. No real SMS is sent.
 * Needs the local Postgres from `npm run db:local`. Creates and removes a test
 * organization ending in @test.example.
 *
 * Usage: npm run test:telephony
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
const PORT = Number(process.env.CHECK_TELEPHONY_PORT ?? 4198);
const BASE = `http://localhost:${PORT}`;
const AUTH_TOKEN = "test-auth-token-0123456789";
const ACCOUNT_SID = "ACtest0000000000000000000000000000";
const CRON_SECRET = crypto.randomBytes(24).toString("hex");
const prisma = new PrismaClient();

let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("ok  ", name);
  else { failures++; console.log("FAIL", name, extra); }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ----------------------------- Mock Twilio API ---------------------------- */

const sentSms = [];
const mockServer = http.createServer((req, res) => {
  if (req.method === "POST" && req.url?.includes("/Messages.json")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      const sid = `SM${String(sentSms.length + 1).padStart(4, "0")}test`;
      sentSms.push({ sid, ...form });
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ sid, status: "queued" }));
    });
    return;
  }
  res.writeHead(404).end();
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
  TWILIO_ACCOUNT_SID: ACCOUNT_SID,
  TWILIO_AUTH_TOKEN: AUTH_TOKEN,
  TWILIO_API_BASE_URL: `http://127.0.0.1:${mockPort}`,
  WEBHOOK_BASE_URL: "",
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

function sign(url, params) {
  let data = url;
  for (const key of Object.keys(params).sort()) data += key + params[key];
  return crypto.createHmac("sha1", AUTH_TOKEN).update(Buffer.from(data, "utf8")).digest("base64");
}

async function webhook(pathName, params, { validSignature = true } = {}) {
  const url = `${BASE}${pathName}`;
  const signature = validSignature ? sign(url, params) : "invalid-signature";
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": signature },
    body: new URLSearchParams(params).toString(),
  });
  return { status: res.status, text: await res.text() };
}

async function runCron(secret = CRON_SECRET) {
  return call("POST", "/api/v1/internal/cron", null, {}, { "X-Cron-Secret": secret });
}

const contactIp = () => ({ "X-Forwarded-For": `198.51.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 200) + 10}` });

/* ---------------------------------- Test ---------------------------------- */

const stamp = Date.now();
const testEmail = `telephony-check-${stamp}@test.example`;
const testPhone = "+493055501999";
const forwardingPhone = "+493055501111";
const password = "TelefonieTest123!";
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
    // Test organization: live mode, connected number, forwarding, enabled automation.
    const passwordHash = await bcrypt.hash(password, 10);
    const org = await prisma.organization.create({
      data: {
        name: "Telefonie Test GmbH",
        email: testEmail,
        mode: "live",
        plan: "starter",
        subscriptionStatus: "none",
        locale: "de",
        timezone: "Europe/Berlin",
        forwardingNumber: forwardingPhone,
      },
    });
    orgId = org.id;
    const user = await prisma.user.create({
      data: { organizationId: org.id, name: "Test Inhaber", email: testEmail, role: "owner", passwordHash, emailVerified: true },
    });
    const phone = await prisma.phoneNumber.create({
      data: { organizationId: org.id, number: testPhone, label: "Testnummer", connectionStatus: "connected", active: true },
    });
    const template = await prisma.messageTemplate.create({
      data: {
        organizationId: org.id,
        name: "Testvorlage",
        language: "de",
        isDefault: true,
        body: "Guten Tag {{company}}: Wir haben Ihren Anruf verpasst. Bitte rufen Sie kurz zurück.",
      },
    });
    const automation = await prisma.automation.create({
      data: {
        organizationId: org.id,
        name: "Missed-call follow-up",
        trigger: "call.missed",
        messageTemplateId: template.id,
        enabled: true,
        status: "active",
        settings: {
          delaySeconds: 0,
          duplicatePrevention: true,
          maxMessagesPerNumberPerDay: 1,
          quietHours: { enabled: false, start: "20:00", end: "07:00" },
          respondOutsideWorkingHours: true,
        },
      },
    });

    const login = await call("POST", "/api/v1/auth/login", null, { email: testEmail, password }, contactIp());
    check("owner login 200", login.status === 200, login.text.slice(0, 200));
    const token = login.json?.data?.accessToken;

    /* ---------- Signature checks ---------- */
    const badVoice = await webhook("/webhooks/twilio/voice", { CallSid: "CAinvalid1", From: "+491701111111", To: testPhone }, { validSignature: false });
    check("voice with invalid signature -> 403", badVoice.status === 403);
    const badStatus = await webhook("/webhooks/twilio/message-status", { MessageSid: "SM1", MessageStatus: "delivered" }, { validSignature: false });
    check("message-status with invalid signature -> 403", badStatus.status === 403);

    /* ---------- Incoming call with forwarding ---------- */
    const callSid1 = `CA${stamp}001`;
    const caller1 = "+491701234501";
    const voice1 = await webhook("/webhooks/twilio/voice", { CallSid: callSid1, From: caller1, To: testPhone, CallerName: "Test Anrufer" });
    check("voice webhook 200 with Dial TwiML", voice1.status === 200 && voice1.text.includes("<Dial") && voice1.text.includes(forwardingPhone), voice1.text.slice(0, 200));
    check("voice webhook dials voice-status", voice1.text.includes("/webhooks/twilio/voice-status"));
    const voiceDup = await webhook("/webhooks/twilio/voice", { CallSid: callSid1, From: caller1, To: testPhone, CallerName: "Test Anrufer" });
    check("voice retry acknowledged without second call", voiceDup.status === 200 && (await prisma.call.count({ where: { providerCallId: callSid1 } })) === 1);

    const missed1 = await webhook("/webhooks/twilio/voice-status", { CallSid: callSid1, DialCallStatus: "no-answer", DialCallDuration: "0" });
    check("voice-status 200", missed1.status === 200);
    const callRow = await prisma.call.findUnique({ where: { providerCallId: callSid1 } });
    check("call stored as missed", callRow?.status === "missed");
    const lead1 = await prisma.lead.findFirst({ where: { organizationId: org.id, phone: caller1 } });
    check("lead created from missed call", Boolean(lead1) && lead1.status === "new" && lead1.callId === callRow?.id);
    const run1 = await prisma.automationRun.findFirst({ where: { organizationId: org.id, callId: callRow?.id } });
    check("automation run queued", run1?.state === "queued", JSON.stringify(run1));

    // Cron endpoint requires the secret.
    const cronNoSecret = await runCron("wrong-secret");
    check("cron without valid secret -> 403", cronNoSecret.status === 403);
    const cron1 = await runCron();
    check("cron processes queued run", cron1.status === 200 && cron1.json?.data?.sent === 1 && cron1.json?.data?.failed === 0, JSON.stringify(cron1.json));
    check("exactly one SMS sent via Twilio", sentSms.length === 1, `count=${sentSms.length}`);
    const sms1 = sentSms[0];
    check("SMS goes to caller from connected number", sms1?.To === caller1 && sms1?.From === testPhone);
    check("SMS template placeholder replaced with company name", sms1?.Body?.includes("Telefonie Test GmbH") && !sms1?.Body?.includes("{{company}}"), sms1?.Body);
    const outMsg1 = await prisma.message.findUnique({ where: { providerMessageId: sms1?.sid } });
    check("outbound message stored as automated live message", outMsg1?.isAutomated === true && outMsg1?.isDemo === false && outMsg1?.status === "sent");
    const run1After = await prisma.automationRun.findUnique({ where: { id: run1.id } });
    check("run marked sent", run1After?.state === "sent");

    // Twilio retries the status callback: no second SMS, no second run.
    await webhook("/webhooks/twilio/voice-status", { CallSid: callSid1, DialCallStatus: "no-answer", DialCallDuration: "0" });
    const cronRetry = await runCron();
    check("duplicate voice-status causes no second run or SMS", sentSms.length === 1 && (await prisma.automationRun.count({ where: { callId: callRow?.id } })) === 1 && cronRetry.json?.data?.processed === 0, JSON.stringify(cronRetry.json));

    /* ---------- Answered call: no lead, no SMS ---------- */
    const callSid2 = `CA${stamp}002`;
    await webhook("/webhooks/twilio/voice", { CallSid: callSid2, From: "+491701234502", To: testPhone });
    await webhook("/webhooks/twilio/voice-status", { CallSid: callSid2, DialCallStatus: "completed", DialCallDuration: "47" });
    const answeredCall = await prisma.call.findUnique({ where: { providerCallId: callSid2 } });
    check("answered call has status answered and duration", answeredCall?.status === "answered" && answeredCall?.duration === 47);
    check("answered call creates no lead or SMS", (await prisma.lead.count({ where: { organizationId: org.id, phone: "+491701234502" } })) === 0 && sentSms.length === 1);

    /* ---------- Rate limit: max 1 SMS per number per day ---------- */
    const callSid3 = `CA${stamp}003`;
    await webhook("/webhooks/twilio/voice", { CallSid: callSid3, From: caller1, To: testPhone });
    await webhook("/webhooks/twilio/voice-status", { CallSid: callSid3, DialCallStatus: "no-answer", DialCallDuration: "0" });
    const callRow3 = await prisma.call.findUnique({ where: { providerCallId: callSid3 } });
    const run3 = await prisma.automationRun.findFirst({ where: { callId: callRow3?.id } });
    check("second call from same number skipped by daily limit", run3?.state === "skipped" && run3?.reason === "rate_limited", JSON.stringify(run3));
    await runCron();
    check("no second SMS to same number", sentSms.length === 1);

    /* ---------- STOP handling ---------- */
    const stopRes = await webhook("/webhooks/twilio/message", { MessageSid: `SM${stamp}stop`, From: caller1, To: testPhone, Body: "STOP" });
    check("inbound STOP webhook 200", stopRes.status === 200);
    const lead1AfterStop = await prisma.lead.findUnique({ where: { id: lead1.id } });
    const excluded = await prisma.excludedNumber.findFirst({ where: { organizationId: org.id, number: caller1 } });
    check("STOP opts contact out", Boolean(lead1AfterStop?.optedOutAt) && Boolean(excluded));
    const stopDup = await webhook("/webhooks/twilio/message", { MessageSid: `SM${stamp}stop`, From: caller1, To: testPhone, Body: "STOP" });
    check("duplicate inbound message stored once", stopDup.status === 200 && (await prisma.message.count({ where: { providerMessageId: `SM${stamp}stop` } })) === 1);

    /* ---------- Inbound SMS creates/reuses lead ---------- */
    const caller3 = "+491701234503";
    const inbound = await webhook("/webhooks/twilio/message", { MessageSid: `SM${stamp}in`, From: caller3, To: testPhone, Body: "Hallo, wann können Sie kommen?" });
    check("inbound SMS webhook 200", inbound.status === 200);
    const lead3 = await prisma.lead.findFirst({ where: { organizationId: org.id, phone: caller3 } });
    const inMsg = await prisma.message.findUnique({ where: { providerMessageId: `SM${stamp}in` } });
    check("inbound message stored and linked", inMsg?.direction === "inbound" && inMsg?.status === "received" && inMsg?.leadId === lead3?.id);
    check("incoming notification created", (await prisma.notification.count({ where: { organizationId: org.id, type: "incoming_message" } })) >= 1);

    /* ---------- Manual SMS + delivery status ---------- */
    const manual = await call("POST", `/api/v1/threads/${lead3.id}/messages`, token, { content: "Wir rufen Sie in Kürze zurück." }, contactIp());
    check("manual SMS in live mode -> 201 sent", manual.status === 201 && manual.json?.data?.status === "sent", manual.text.slice(0, 200));
    const manualSms = sentSms.at(-1);
    check("manual SMS sent via Twilio to lead", manualSms?.To === caller3 && manualSms?.Body === "Wir rufen Sie in Kürze zurück." && manualSms?.From === testPhone);
    const delivered = await webhook("/webhooks/twilio/message-status", { MessageSid: manualSms.sid, MessageStatus: "delivered" });
    check("message-status delivered -> 204", delivered.status === 204);
    const manualMsg = await prisma.message.findUnique({ where: { providerMessageId: manualSms.sid } });
    check("manual message marked delivered", manualMsg?.status === "delivered" && manualMsg?.isAutomated === false);
    const failed = await webhook("/webhooks/twilio/message-status", { MessageSid: manualSms.sid, MessageStatus: "failed", ErrorCode: "30008" });
    const failedMsg = await prisma.message.findUnique({ where: { providerMessageId: manualSms.sid } });
    check("message-status failed stored with error code", failed.status === 204 && failedMsg?.status === "failed" && failedMsg?.errorCode === "30008");
    check("failed delivery notification created", (await prisma.notification.count({ where: { organizationId: org.id, type: "failed_delivery" } })) >= 1);

    /* ---------- Quiet hours skip ---------- */
    await prisma.automation.update({
      where: { id: automation.id },
      data: {
        settings: {
          delaySeconds: 0,
          duplicatePrevention: true,
          maxMessagesPerNumberPerDay: 1,
          quietHours: { enabled: true, start: "00:00", end: "23:59" },
          respondOutsideWorkingHours: true,
        },
      },
    });
    const callSid4 = `CA${stamp}004`;
    await webhook("/webhooks/twilio/voice", { CallSid: callSid4, From: "+491701234504", To: testPhone });
    await webhook("/webhooks/twilio/voice-status", { CallSid: callSid4, DialCallStatus: "busy", DialCallDuration: "0" });
    const callRow4 = await prisma.call.findUnique({ where: { providerCallId: callSid4 } });
    const run4 = await prisma.automationRun.findFirst({ where: { callId: callRow4?.id } });
    check("call in quiet hours skipped", run4?.state === "skipped" && run4?.reason === "quiet_hours", JSON.stringify(run4));
    await prisma.automation.update({
      where: { id: automation.id },
      data: { settings: { delaySeconds: 0, duplicatePrevention: true, maxMessagesPerNumberPerDay: 1, quietHours: { enabled: false, start: "20:00", end: "07:00" }, respondOutsideWorkingHours: true } },
    });

    /* ---------- No forwarding number: immediate missed handling ---------- */
    await prisma.organization.update({ where: { id: org.id }, data: { forwardingNumber: null } });
    const callSid5 = `CA${stamp}005`;
    const noForward = await webhook("/webhooks/twilio/voice", { CallSid: callSid5, From: "+491701234505", To: testPhone });
    check("call without forwarding number gets empty TwiML", noForward.status === 200 && noForward.text.includes("<Response/>"));
    const run5 = await prisma.automationRun.findFirst({ where: { call: { providerCallId: callSid5 } } });
    check("call without forwarding queues missed-call run", run5?.state === "queued", JSON.stringify(run5));
    await runCron();
    check("follow-up SMS sent for call without forwarding", sentSms.at(-1)?.To === "+491701234505");

    /* ---------- Automation settings API ---------- */
    const automations = await call("GET", "/api/v1/automations", token);
    check("GET automations lists enabled active automation", automations.status === 200 && automations.json?.data?.[0]?.enabled === true && automations.json?.data?.[0]?.status === "active", automations.text.slice(0, 200));
    const disable = await call("PATCH", `/api/v1/automations/${automation.id}`, token, { enabled: false }, contactIp());
    check("PATCH automation disable -> paused", disable.status === 200 && disable.json?.data?.status === "paused", disable.text.slice(0, 200));

    // Delayed run: queue with delaySeconds 120 and confirm cron does not send early.
    await prisma.automation.update({
      where: { id: automation.id },
      data: { enabled: true, settings: { delaySeconds: 120, duplicatePrevention: true, maxMessagesPerNumberPerDay: 1, quietHours: { enabled: false, start: "20:00", end: "07:00" }, respondOutsideWorkingHours: true } },
    });
    const beforeDelay = sentSms.length;
    const callSid6 = `CA${stamp}006`;
    await webhook("/webhooks/twilio/voice", { CallSid: callSid6, From: "+491701234506", To: testPhone });
    const run6 = await prisma.automationRun.findFirst({ where: { call: { providerCallId: callSid6 } } });
    const delayOk = run6 && run6.scheduledAt.getTime() > Date.now() + 110_000;
    check("delaySeconds delays the queued run", Boolean(delayOk), run6 ? run6.scheduledAt.toISOString() : "no run");
    await runCron();
    check("delayed run is not sent before its time", sentSms.length === beforeDelay);
    await prisma.automationRun.update({ where: { id: run6.id }, data: { scheduledAt: new Date(Date.now() - 1000) } });
    await runCron();
    check("delayed run is sent once due", sentSms.length === beforeDelay + 1 && sentSms.at(-1)?.To === "+491701234506");

    console.log(failures === 0 ? "\nALL TELEPHONY CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
    process.exitCode = failures === 0 ? 0 : 1;
  }
} finally {
  await stopChild();
  mockServer.close();
  if (orgId) await prisma.organization.deleteMany({ where: { id: orgId } });
  if (orgId) await prisma.webhookEvent.deleteMany({ where: { eventKey: { contains: String(stamp) } } });
  await prisma.$disconnect();
}
