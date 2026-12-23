/**
 * API smoke check against a running backend with seeded demo data.
 * Usage: node scripts/smoke.mjs   (BASE_URL defaults to http://localhost:4100)
 */
const BASE = process.env.BASE_URL ?? "http://localhost:4100";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("ok  ", name);
  else { failures++; console.log("FAIL", name, extra); }
};
async function call(method, path, token, body, extraHeaders = {}) {
  const res = await fetch(BASE + path, {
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

// Each run uses its own documentation IP addresses so repeated runs stay independent.
const runOctet = Math.floor(Math.random() * 250) + 1;
const testIp = (host) => ({ "X-Forwarded-For": `198.51.${runOctet}.${host}` });

const health = await call("GET", "/health");
check("health 200", health.status === 200);

const login = await call("POST", "/api/v1/auth/login", null, { email: "owner@demo.missedlead.de", password: "Demo1234!" });
check("owner login 200", login.status === 200, JSON.stringify(login.json).slice(0, 200));
let token = login.json.data.accessToken;
const refresh = login.json.data.refreshToken;
check("login meta mode demo", login.json.meta.mode === "demo");
check("no password hash leaked", !JSON.stringify(login.json).includes("passwordHash"));

const me = await call("GET", "/api/v1/auth/me", token);
check("me 200 owner", me.status === 200 && me.json.data.user.role === "owner");
check("me unreadNotifications number", typeof me.json.data.unreadNotifications === "number");

const refreshed = await call("POST", "/api/v1/auth/refresh", null, { refreshToken: refresh });
check("refresh 200", refreshed.status === 200 && refreshed.json.data.accessToken);
// Rotation revokes the old session, so later calls use the new access token.
if (refreshed.json?.data?.accessToken) token = refreshed.json.data.accessToken;
const oldRefresh = await call("POST", "/api/v1/auth/refresh", null, { refreshToken: refresh });
check("old refresh token rejected after rotation", oldRefresh.status === 401);

const kpis = await call("GET", "/api/v1/dashboard/kpis", token);
check("kpis 200", kpis.status === 200);
check("kpis has numbers", ["totalCalls", "missedCalls", "recoveredLeads", "pendingCallbacks", "convertedLeads", "recoveryRate"].every((k) => typeof kpis.json.data[k] === "number"), JSON.stringify(kpis.json.data));
console.log("     kpis:", JSON.stringify({ total: kpis.json.data.totalCalls, missed: kpis.json.data.missedCalls, recovered: kpis.json.data.recoveredLeads, pending: kpis.json.data.pendingCallbacks, converted: kpis.json.data.convertedLeads, rate: kpis.json.data.recoveryRate, changes: kpis.json.data.changes }));

const charts = await call("GET", "/api/v1/dashboard/charts?from=2026-11-01&to=2026-12-23", token);
check("charts 200", charts.status === 200 && charts.json.data.daily.length > 0 && charts.json.data.statusDistribution.length > 0);
const badRange = await call("GET", "/api/v1/dashboard/kpis?from=2026-12-23&to=2026-12-01", token);
check("bad range 400", badRange.status === 400);

const activity = await call("GET", "/api/v1/dashboard/activity?limit=5", token);
check("activity feed", activity.status === 200 && activity.json.data.length > 0);

const pending = await call("GET", "/api/v1/dashboard/pending-actions", token);
check("pending actions keys", pending.status === 200 && ["callbacks", "unassignedLeads", "unansweredMessages", "failedMessages"].every((k) => typeof pending.json.data[k].count === "number"));
console.log("     pending:", JSON.stringify(Object.fromEntries(Object.entries(pending.json.data).map(([k, v]) => [k, v.count]))));

const calls = await call("GET", "/api/v1/calls?status=missed&pageSize=3", token);
check("calls list missed", calls.status === 200 && calls.json.data.length > 0 && calls.json.data.every((c) => c.status === "missed"));
const callId = calls.json.data[0].id;
const callDetail = await call("GET", `/api/v1/calls/${callId}`, token);
check("call detail", callDetail.status === 200 && Array.isArray(callDetail.json.data.messages));
const phoneFilter = await call("GET", `/api/v1/calls?phone=${encodeURIComponent(calls.json.data[0].callerNumber.slice(0, 7))}`, token);
check("calls phone filter", phoneFilter.status === 200 && phoneFilter.json.data.length > 0);

const leads = await call("GET", "/api/v1/leads?pageSize=5&sort=createdAt&order=desc", token);
check("leads list", leads.status === 200 && leads.json.data.length === 5 && leads.json.meta.statusCounts);
const lead = leads.json.data[0];
const leadDetail = await call("GET", `/api/v1/leads/${lead.id}`, token);
check("lead detail with call+messages+notes", leadDetail.status === 200 && Array.isArray(leadDetail.json.data.messages) && Array.isArray(leadDetail.json.data.notes) && leadDetail.json.data.call);

const team = await call("GET", "/api/v1/team", token);
check("team list 4", team.status === 200 && team.json.data.length === 4);
const employee = team.json.data.find((u) => u.email === "employee@demo.missedlead.de");

const patched = await call("PATCH", `/api/v1/leads/${lead.id}`, token, { status: "contacted", assignedUserId: employee.id });
check("lead patch status+assign", patched.status === 200 && patched.json.data.status === "contacted" && patched.json.data.assignedUser?.id === employee.id, JSON.stringify(patched.json).slice(0, 200));

const note = await call("POST", `/api/v1/leads/${lead.id}/notes`, token, { body: "Rauchtest: Kunde zurückgerufen." });
check("note create 201", note.status === 201);
const timeline = await call("GET", `/api/v1/leads/${lead.id}/timeline`, token);
check("timeline has entries", timeline.status === 200 && timeline.json.data.some((i) => i.type === "note") && timeline.json.data.some((i) => i.type === "activity"));

const sendMsg = await call("POST", `/api/v1/leads/${lead.id}/messages`, token, { content: "Testnachricht" });
check("send in demo returns 409", sendMsg.status === 409 && sendMsg.json.error.code === "MESSAGING_NOT_CONFIGURED", JSON.stringify(sendMsg.json));

const threads = await call("GET", "/api/v1/threads?pageSize=5", token);
check("threads list", threads.status === 200 && threads.json.data.length > 0 && threads.json.data[0].lastMessage && typeof threads.json.data[0].unreadCount === "number");
const threadLeadId = threads.json.data[0].lead.id;
const threadMsgs = await call("GET", `/api/v1/threads/${threadLeadId}/messages`, token);
check("thread messages ascending", threadMsgs.status === 200 && threadMsgs.json.data.messages.length > 0);
const read = await call("POST", `/api/v1/threads/${threadLeadId}/read`, token);
check("mark read", read.status === 200 && typeof read.json.data.updated === "number");

const templates = await call("GET", "/api/v1/templates", token);
check("templates 3", templates.status === 200 && templates.json.data.length === 3);
const createdTemplate = await call("POST", "/api/v1/templates", token, { name: "Test", language: "de", body: "Hallo, wir melden uns." });
check("template create 201", createdTemplate.status === 201);
const deletedTemplate = await call("DELETE", `/api/v1/templates/${createdTemplate.json.data.id}`, token);
check("template delete 204", deletedTemplate.status === 204);
const automationTemplate = templates.json.data.find((t) => t.name.startsWith("Verpasster"));
const deleteInUse = await call("DELETE", `/api/v1/templates/${automationTemplate.id}`, token);
check("template in use blocked", deleteInUse.status === 409);

// Employee role
const empLogin = await call("POST", "/api/v1/auth/login", null, { email: "employee@demo.missedlead.de", password: "Demo1234!" });
const empToken = empLogin.json.data.accessToken;
const empId = empLogin.json.data.user.id;
const empLeads = await call("GET", "/api/v1/leads?pageSize=100", empToken);
check("employee sees only own leads", empLeads.status === 200 && empLeads.json.data.every((l) => l.assignedUserId === empId) && empLeads.json.data.length > 0);
const unassigned = await call("GET", "/api/v1/leads?pageSize=100&assignedTo=unassigned", token);
const otherLead = unassigned.json.data[0];
if (otherLead) {
  const foreign = await call("GET", `/api/v1/leads/${otherLead.id}`, empToken);
  check("employee gets 404 on foreign lead", foreign.status === 404);
  const empPatch = await call("PATCH", `/api/v1/leads/${otherLead.id}`, empToken, { status: "lost" });
  check("employee cannot patch foreign lead", empPatch.status === 404);
}
const empReassign = await call("PATCH", `/api/v1/leads/${lead.id}`, empToken, { assignedUserId: empId });
check("employee cannot reassign lead", empReassign.status === 403);
const empPatchOwn = await call("PATCH", `/api/v1/leads/${lead.id}`, empToken, { status: "interested" });
check("employee can update own lead", empPatchOwn.status === 200 && empPatchOwn.json.data.status === "interested");
const empTemplate = await call("POST", "/api/v1/templates", empToken, { name: "X", body: "Y" });
check("employee cannot create template", empTemplate.status === 403);

// Second organization isolation
const reg = await call("POST", "/api/v1/auth/register", null, { organizationName: "Test Sanitär GmbH", name: "Max Test", email: `max.${Date.now()}@test.example`, password: "Testpassword1" }, testIp(5));
check("register 201", reg.status === 201 && reg.json.data.organization.mode === "demo");
const otherToken = reg.json.data.accessToken;
const cross = await call("GET", `/api/v1/leads/${lead.id}`, otherToken);
check("cross-org lead is 404", cross.status === 404);
const crossCall = await call("GET", `/api/v1/calls/${callId}`, otherToken);
check("cross-org call is 404", crossCall.status === 404);
const newOrgLeads = await call("GET", "/api/v1/leads", otherToken);
check("new org sees empty lead list", newOrgLeads.status === 200 && newOrgLeads.json.data.length === 0);
const newOrgKpis = await call("GET", "/api/v1/dashboard/kpis", otherToken);
check("new org kpis zero", newOrgKpis.status === 200 && newOrgKpis.json.data.totalCalls === 0, JSON.stringify(newOrgKpis.json).slice(0, 150));

// Auth
const noAuth = await call("GET", "/api/v1/leads");
check("no token 401", noAuth.status === 401);
const badToken = await call("GET", "/api/v1/leads", "invalid.token.value");
check("bad token 401", badToken.status === 401);

// Validation and errors
const badLead = await call("POST", "/api/v1/leads", token, { phone: "abc" });
check("invalid phone 400", badLead.status === 400);
const badEmail = await call("POST", "/api/v1/auth/register", null, { organizationName: "Test GmbH", name: "Max Test", email: "not-an-email", password: "Testpassword1" });
check("invalid email 400", badEmail.status === 400);
const dupEmail = await call("POST", "/api/v1/auth/register", null, { organizationName: "Test GmbH", name: "Max Test", email: "owner@demo.missedlead.de", password: "Testpassword1" });
check("duplicate email 409", dupEmail.status === 409);
const unknownRoute = await call("GET", "/api/v1/nope", token);
check("unknown route 404", unknownRoute.status === 404);

// Phase 2: settings, templates, team roles
const company = await call("GET", "/api/v1/settings/company", token);
check("company settings 200", company.status === 200 && company.json.data.name === "Nordwind Haustechnik GmbH");
const companyPatch = await call("PATCH", "/api/v1/settings/company", token, { locale: "en", timezone: "Europe/Vienna" });
check("company settings patch 200", companyPatch.status === 200 && companyPatch.json.data.timezone === "Europe/Vienna");
const companyBack = await call("PATCH", "/api/v1/settings/company", token, { locale: "de", timezone: "Europe/Berlin" });
check("company settings restore", companyBack.status === 200 && companyBack.json.data.locale === "de");
const badTz = await call("PATCH", "/api/v1/settings/company", token, { timezone: "Mars/Olympus" });
check("invalid timezone 400", badTz.status === 400);
const companyNoAuth = await call("GET", "/api/v1/settings/company");
check("settings without token 401", companyNoAuth.status === 401);
const phones = await call("GET", "/api/v1/settings/phones", token);
check("phones list", phones.status === 200 && phones.json.data.numbers.length === 1 && phones.json.data.numbers[0].connectionStatus === "demo");
const prefs = await call("GET", "/api/v1/settings/notifications", token);
check("notification prefs 200", prefs.status === 200 && prefs.json.data.newLeadAlerts === true);
const prefsPatch = await call("PATCH", "/api/v1/settings/notifications", token, { callbackReminders: false });
check("notification prefs patch", prefsPatch.status === 200 && prefsPatch.json.data.callbackReminders === false && prefsPatch.json.data.newLeadAlerts === true);
await call("PATCH", "/api/v1/settings/notifications", token, { callbackReminders: true });
const empSettings = await call("PATCH", "/api/v1/settings/company", empToken, { name: "Should Not Change" });
check("employee cannot change company", empSettings.status === 403);
const empNotif = await call("PATCH", "/api/v1/settings/notifications", empToken, { newLeadAlerts: false });
check("employee cannot change notifications", empNotif.status === 403);
const adminLogin = await call("POST", "/api/v1/auth/login", null, { email: "admin@demo.missedlead.de", password: "Demo1234!" });
const adminToken = adminLogin.json.data.accessToken;
const employee2 = team.json.data.find((u) => u.email === "employee2@demo.missedlead.de");
const adminTeamPatch = await call("PATCH", `/api/v1/team/${employee2.id}`, adminToken, { role: "admin" });
check("admin cannot change roles", adminTeamPatch.status === 403);
const promote = await call("PATCH", `/api/v1/team/${employee2.id}`, token, { role: "admin" });
check("owner promotes employee", promote.status === 200 && promote.json.data.role === "admin");
const demote = await call("PATCH", `/api/v1/team/${employee2.id}`, token, { role: "employee" });
check("owner demotes admin", demote.status === 200 && demote.json.data.role === "employee");
const selfId = login.json.data.user.id;
const selfRole = await call("PATCH", `/api/v1/team/${selfId}`, token, { role: "admin" });
check("owner cannot change own role", selfRole.status === 400);
const crossOrgCompany = await call("GET", "/api/v1/settings/company", otherToken);
check("second org gets own company", crossOrgCompany.status === 200 && crossOrgCompany.json.data.name !== "Nordwind Haustechnik GmbH");
const threadSend = await call("POST", `/api/v1/threads/${threadLeadId}/messages`, token, { content: "Test" });
check("thread send in demo returns 409", threadSend.status === 409 && threadSend.json.error.code === "MESSAGING_NOT_CONFIGURED");
const sessions = await call("GET", "/api/v1/auth/sessions", token);
check("sessions list", sessions.status === 200 && sessions.json.data.length >= 1 && sessions.json.data.some((s) => s.current));

// Security: headers and login throttling
const headerRes = await fetch(BASE + "/health");
check(
  "security headers present",
  headerRes.headers.get("x-content-type-options") === "nosniff" &&
    headerRes.headers.get("x-frame-options") === "DENY" &&
    headerRes.headers.get("referrer-policy") === "no-referrer" &&
    (headerRes.headers.get("strict-transport-security") ?? "").includes("max-age=") &&
    (headerRes.headers.get("content-security-policy") ?? "").includes("default-src 'none'") &&
    headerRes.headers.get("x-powered-by") === null,
  JSON.stringify(Object.fromEntries(headerRes.headers.entries())),
);
const authMeRes = await fetch(BASE + "/api/v1/auth/me", { headers: { Authorization: `Bearer ${token}` } });
check("auth cache-control no-store", authMeRes.headers.get("cache-control") === "no-store");

// Per-account limit: 5 failed logins, the next attempt is blocked from any IP.
const accountIp = testIp(10);
const throttleEmail = `throttle.${Date.now()}@test.example`;
const failStatuses = [];
for (let i = 0; i < 5; i++) {
  const res = await call("POST", "/api/v1/auth/login", null, { email: throttleEmail, password: "WrongPassword1" }, accountIp);
  failStatuses.push(res.status);
}
check("five failed logins return 401", failStatuses.every((s) => s === 401), failStatuses.join(","));
const blockedAccount = await call("POST", "/api/v1/auth/login", null, { email: throttleEmail, password: "WrongPassword1" }, accountIp);
check("sixth attempt is blocked with 429", blockedAccount.status === 429 && blockedAccount.json?.error?.code === "TOO_MANY_ATTEMPTS", JSON.stringify(blockedAccount.json));
const blockedRes = await fetch(BASE + "/api/v1/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...accountIp },
  body: JSON.stringify({ email: throttleEmail, password: "WrongPassword1" }),
});
check("blocked response sends Retry-After", blockedRes.status === 429 && Number(blockedRes.headers.get("retry-after")) > 0);
const otherIp = await call("POST", "/api/v1/auth/login", null, { email: throttleEmail, password: "WrongPassword1" }, testIp(11));
check("account limit also holds from another IP", otherIp.status === 429);

// Per-IP limit: 20 failed logins across different accounts, the next attempt from that IP is blocked.
const ipHeader = testIp(20);
let ipFailures = 0;
for (let i = 0; i < 20; i++) {
  const res = await call("POST", "/api/v1/auth/login", null, { email: `ipcheck.${Date.now()}.${i}@test.example`, password: "WrongPassword1" }, ipHeader);
  if (res.status === 401) ipFailures++;
}
check("twenty failed logins across accounts return 401", ipFailures === 20, `got ${ipFailures}`);
const blockedIp = await call("POST", "/api/v1/auth/login", null, { email: `ipcheck.final.${Date.now()}@test.example`, password: "WrongPassword1" }, ipHeader);
check("next attempt from same IP is blocked with 429", blockedIp.status === 429 && blockedIp.json?.error?.code === "TOO_MANY_ATTEMPTS");
const blockedIpRes = await fetch(BASE + "/api/v1/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...ipHeader },
  body: JSON.stringify({ email: "owner@demo.missedlead.de", password: "Demo1234!" }),
});
check("IP limit blocks even correct credentials from that IP", blockedIpRes.status === 429 && Number(blockedIpRes.headers.get("retry-after")) > 0);

// The demo login keeps working from another IP.
const demoAgain = await call("POST", "/api/v1/auth/login", null, { email: "owner@demo.missedlead.de", password: "Demo1234!" }, testIp(30));
check("demo login still works after throttled attempts", demoAgain.status === 200 && demoAgain.json.data.user.role === "owner");

// Registration limit: 5 successful registrations per IP and hour, the 6th is blocked.
const regIp = testIp(40);
const regStatuses = [];
for (let i = 0; i < 5; i++) {
  const res = await call(
    "POST",
    "/api/v1/auth/register",
    null,
    { organizationName: `Limit Test ${i}`, name: "Limit Test", email: `reglimit.${Date.now()}.${i}@test.example`, password: "Testpassword1" },
    regIp,
  );
  regStatuses.push(res.status);
}
check("five registrations from one IP return 201", regStatuses.every((s) => s === 201), regStatuses.join(","));
const regBlocked = await call(
  "POST",
  "/api/v1/auth/register",
  null,
  { organizationName: "Limit Test 6", name: "Limit Test", email: `reglimit.${Date.now()}.extra@test.example`, password: "Testpassword1" },
  regIp,
);
check(
  "sixth registration from same IP is blocked with 429 and Retry-After",
  regBlocked.status === 429 && regBlocked.json?.error?.code === "TOO_MANY_ATTEMPTS" && Number(regBlocked.headers.get("retry-after")) > 0,
  JSON.stringify(regBlocked.json),
);
const regOtherIp = await call(
  "POST",
  "/api/v1/auth/register",
  null,
  { organizationName: "Limit Test Other", name: "Limit Test", email: `reglimit.${Date.now()}.other@test.example`, password: "Testpassword1" },
  testIp(41),
);
check("registration from another IP still works", regOtherIp.status === 201);

// Password change limit: 5 wrong current passwords per user, the next attempt is blocked.
const pwUser = await call(
  "POST",
  "/api/v1/auth/register",
  null,
  { organizationName: "Passwort Test", name: "Passwort Test", email: `pwlimit.${Date.now()}@test.example`, password: "Testpassword1" },
  testIp(50),
);
const pwToken = pwUser.json?.data?.accessToken;
const pwStatuses = [];
for (let i = 0; i < 5; i++) {
  const res = await call(
    "POST",
    "/api/v1/auth/password/change",
    pwToken,
    { currentPassword: "WrongPassword1", newPassword: "Newpassword2" },
    testIp(60),
  );
  pwStatuses.push(res.status);
}
check("five wrong current passwords return 400", pwStatuses.every((s) => s === 400), pwStatuses.join(","));
const pwBlocked = await call(
  "POST",
  "/api/v1/auth/password/change",
  pwToken,
  { currentPassword: "WrongPassword1", newPassword: "Newpassword2" },
  testIp(60),
);
check(
  "sixth password change is blocked with 429 and Retry-After",
  pwBlocked.status === 429 && pwBlocked.json?.error?.code === "TOO_MANY_ATTEMPTS" && Number(pwBlocked.headers.get("retry-after")) > 0,
  JSON.stringify(pwBlocked.json),
);
const pwOtherIp = await call(
  "POST",
  "/api/v1/auth/password/change",
  pwToken,
  { currentPassword: "Testpassword1", newPassword: "Newpassword2" },
  testIp(61),
);
check("password limit also holds from another IP for the same user", pwOtherIp.status === 429);

// A normal password change still works and clears the counter.
const pwUser2 = await call(
  "POST",
  "/api/v1/auth/register",
  null,
  { organizationName: "Passwort Test 2", name: "Passwort Test", email: `pwok.${Date.now()}@test.example`, password: "Testpassword1" },
  testIp(51),
);
const pwToken2 = pwUser2.json?.data?.accessToken;
const pwWrongOnce = await call(
  "POST",
  "/api/v1/auth/password/change",
  pwToken2,
  { currentPassword: "WrongPassword1", newPassword: "Newpassword2" },
  testIp(62),
);
const pwOk = await call(
  "POST",
  "/api/v1/auth/password/change",
  pwToken2,
  { currentPassword: "Testpassword1", newPassword: "Newpassword2" },
  testIp(62),
);
check("password change with correct current password returns 204", pwWrongOnce.status === 400 && pwOk.status === 204, `${pwWrongOnce.status},${pwOk.status}`);
const pwLogin = await call("POST", "/api/v1/auth/login", null, { email: pwUser2.json.data.user.email, password: "Newpassword2" }, testIp(63));
check("login with the new password works", pwLogin.status === 200);

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
