/**
 * Permanent check for the production protection defaults.
 *
 * Starts its own backend on CHECK_PORT (default 4199) with NODE_ENV=production and
 * without DEMO_READ_ONLY / ALLOW_REGISTRATION overrides. Verifies that demo data is
 * read-only and that open registration is closed. Needs the local database from
 * .env with a seeded demo organization (same as scripts/smoke.mjs).
 *
 * Usage: npm run test:readonly
 */
import "dotenv/config";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");
const PORT = Number(process.env.CHECK_PORT ?? 4199);
const BASE = `http://localhost:${PORT}`;
const prisma = new PrismaClient();

let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("ok  ", name);
  else { failures++; console.log("FAIL", name, extra); }
};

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
  let json = null;
  const text = await res.text();
  if (text) { try { json = JSON.parse(text); } catch { json = text; } }
  return { status: res.status, json, headers: res.headers };
}

// Unique documentation IP per run so repeated runs do not share throttle counters.
const runOctet = Math.floor(Math.random() * 250) + 1;
const testIp = (host) => ({ "X-Forwarded-For": `198.51.${runOctet}.${host}` });

// Child environment: production defaults only, no protection overrides.
const childEnv = { ...process.env };
delete childEnv.DEMO_READ_ONLY;
delete childEnv.ALLOW_REGISTRATION;
Object.assign(childEnv, {
  NODE_ENV: "production",
  PORT: String(PORT),
  JWT_SECRET: crypto.randomBytes(48).toString("hex"),
  CORS_ORIGIN: "https://missedlead-web.vercel.app",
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
    await Promise.race([exitedPromise, new Promise((resolve) => setTimeout(resolve, 3000))]);
    if (!exited) child.kill("SIGKILL");
  }
}

try {
  // Wait for the production-mode instance to accept requests.
  let ready = false;
  for (let i = 0; i < 60 && !exited; i++) {
    try {
      const res = await fetch(BASE + "/health");
      if (res.ok) { ready = true; break; }
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) {
    console.error("Production-mode backend did not start:\n" + childLog);
    process.exitCode = 1;
  } else {
    const health = await call("GET", "/health");
    check("health 200 in production mode", health.status === 200);

    // Demo login exposes the read-only flag for the UI banner.
    const login = await call("POST", "/api/v1/auth/login", null, { email: "owner@demo.missedlead.de", password: "Demo1234!" }, testIp(10));
    check("owner login 200", login.status === 200, JSON.stringify(login.json).slice(0, 200));
    const token = login.json?.data?.accessToken;
    const refreshToken = login.json?.data?.refreshToken;
    check("login reports organization.readOnly true", login.json?.data?.organization?.readOnly === true);
    check("login meta mode demo", login.json?.meta?.mode === "demo");

    const me = await call("GET", "/api/v1/auth/me", token);
    check("me 200", me.status === 200);
    check("me reports organization.readOnly true", me.json?.data?.organization?.readOnly === true);

    // Reading stays fully available.
    const leads = await call("GET", "/api/v1/leads?pageSize=1", token);
    const lead = leads.json?.data?.[0];
    check("GET leads 200", leads.status === 200 && Boolean(lead?.id));
    const templatesBefore = await call("GET", "/api/v1/templates", token);
    check("GET templates 200", templatesBefore.status === 200 && Array.isArray(templatesBefore.json?.data));
    const companyBefore = await call("GET", "/api/v1/settings/company", token);
    check("GET company 200", companyBefore.status === 200 && Boolean(companyBefore.json?.data?.name));

    // Every change request of the demo organization is blocked.
    const mutations = [
      ["PATCH lead", "PATCH", `/api/v1/leads/${lead?.id}`, { status: "lost" }],
      ["add lead note", "POST", `/api/v1/leads/${lead?.id}/notes`, { body: "Read-only check note" }],
      ["create template", "POST", "/api/v1/templates", { name: "Read-only check", body: "Must not be stored" }],
      ["change company", "PATCH", "/api/v1/settings/company", { name: "Changed by check" }],
      ["change notifications", "PATCH", "/api/v1/settings/notifications", { callbackReminders: false }],
      ["change password", "POST", "/api/v1/auth/password/change", { currentPassword: "WrongPassword1", newPassword: "Otherpass123" }],
    ];
    for (const [name, method, pathName, body] of mutations) {
      const res = await call(method, pathName, token, body, testIp(11));
      check(`${name} -> 403 DEMO_READ_ONLY`, res.status === 403 && res.json?.error?.code === "DEMO_READ_ONLY", `${res.status} ${JSON.stringify(res.json).slice(0, 160)}`);
    }

    // Nothing was changed.
    const leadsAfter = await call("GET", "/api/v1/leads?pageSize=1", token);
    check("lead unchanged after blocked patch", leadsAfter.json?.data?.[0]?.status === lead?.status);
    const templatesAfter = await call("GET", "/api/v1/templates", token);
    check("template count unchanged", templatesAfter.json?.data?.length === templatesBefore.json?.data?.length);
    const companyAfter = await call("GET", "/api/v1/settings/company", token);
    check("company unchanged", companyAfter.json?.data?.name === companyBefore.json?.data?.name);

    // The read-only block applies to every role in the demo organization.
    const employee = await call("POST", "/api/v1/auth/login", null, { email: "employee@demo.missedlead.de", password: "Demo1234!" }, testIp(12));
    check("employee login 200", employee.status === 200, JSON.stringify(employee.json).slice(0, 200));
    check("employee readOnly true", employee.json?.data?.organization?.readOnly === true);
    const employeePatch = await call("PATCH", `/api/v1/leads/${lead?.id}`, employee.json?.data?.accessToken, { status: "lost" }, testIp(13));
    check("employee PATCH lead -> 403 DEMO_READ_ONLY", employeePatch.status === 403 && employeePatch.json?.error?.code === "DEMO_READ_ONLY");
    await call("POST", "/api/v1/auth/logout", null, { refreshToken: employee.json?.data?.refreshToken }, testIp(12));

    // Signing out stays possible, and the demo login works again afterwards.
    const logout = await call("POST", "/api/v1/auth/logout", null, { refreshToken }, testIp(10));
    check("logout 204 in read-only demo", logout.status === 204);
    const loginAgain = await call("POST", "/api/v1/auth/login", null, { email: "owner@demo.missedlead.de", password: "Demo1234!" }, testIp(14));
    check("owner login works after blocked changes", loginAgain.status === 200 && Boolean(loginAgain.json?.data?.accessToken));
    await call("POST", "/api/v1/auth/logout", null, { refreshToken: loginAgain.json?.data?.refreshToken }, testIp(14));

    // Open registration is closed and creates no organization.
    const foreignEmail = `readonly-check-${Date.now()}@test.example`;
    const register = await call("POST", "/api/v1/auth/register", null, {
      organizationName: "Fremde Firma GmbH",
      name: "Fremder Nutzer",
      email: foreignEmail,
      password: "Testpassword1",
    }, testIp(15));
    check("register -> 403 REGISTRATION_DISABLED", register.status === 403 && register.json?.error?.code === "REGISTRATION_DISABLED", `${register.status} ${JSON.stringify(register.json).slice(0, 160)}`);
    const foreignOrgs = await prisma.organization.count({ where: { email: foreignEmail } });
    check("no foreign organization created", foreignOrgs === 0, `count=${foreignOrgs}`);

    console.log(failures === 0 ? "\nALL READ-ONLY CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
    process.exitCode = failures === 0 ? 0 : 1;
  }
} finally {
  await stopChild();
  await prisma.$disconnect();
}
