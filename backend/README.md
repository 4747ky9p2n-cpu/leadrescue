# MissedLead Backend (Phase 1)

REST API and database for MissedLead. See [../docs/ARCHITEKTUR.md](../docs/ARCHITEKTUR.md).

- TypeScript, Express 5, Prisma 6, PostgreSQL
- Multi-tenant: every record carries `organizationId`; the organization comes from the access token only
- Roles: `owner`, `admin`, `employee` (employees see only leads assigned to them)
- Demo mode: organizations start with `mode = demo`. No message is sent in demo mode.
- Protection defaults: in production (`NODE_ENV=production`) demo organizations are read-only (`DEMO_READ_ONLY=true`)
  and open registration is closed (`ALLOW_REGISTRATION=false`). Local development keeps both open for tests and seeding.

## Local start

```bash
cd backend
npm install
cp .env.example .env          # set JWT_SECRET
npm run db:local              # starts PostgreSQL on localhost:5433 (separate terminal)
npm run db:generate
npm run db:push
npm run db:seed
npm run dev                   # http://localhost:4100
```

Demo login (password `Demo1234!`):

| Role | Email |
|---|---|
| owner | owner@demo.missedlead.de |
| admin | admin@demo.missedlead.de |
| employee | employee@demo.missedlead.de |
| employee | employee2@demo.missedlead.de |

## Endpoints (`/api/v1`)

Auth: `POST /auth/register` (invite token or open registration), `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`,
`GET /auth/me`, `POST /auth/password/change`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`,
`POST /auth/password/forgot`, `POST /auth/password/reset`, `GET /auth/invites/:token`, `POST /auth/invites/:token/accept`

Dashboard: `GET /dashboard/kpis`, `GET /dashboard/charts`, `GET /dashboard/activity`, `GET /dashboard/pending-actions`

Calls: `GET /calls` (status, from, to, phone, assignedTo, page, pageSize, sort, order), `GET /calls/:id`, `PATCH /calls/:id`

Leads: `GET /leads` (q, status, assignedTo, from, to, sort, order, page, pageSize), `POST /leads`, `GET /leads/:id`,
`PATCH /leads/:id`, `GET /leads/:id/notes`, `POST /leads/:id/notes`, `GET /leads/:id/timeline`, `POST /leads/:id/messages`

Messages: `GET /threads` (q, unread, page, pageSize), `GET /threads/:leadId/messages`, `POST /threads/:leadId/read`,
`POST /threads/:leadId/messages`

Templates: `GET /templates`, `POST /templates`, `PATCH /templates/:id`, `DELETE /templates/:id` (write: owner/admin)

Team: `GET /team`, `PATCH /team/:id` (role `admin` or `employee`, owner only; never the owner's own role),
`GET /team/invites`, `POST /team/invites` (owner/admin; only owner may invite admins), `DELETE /team/invites/:id`

Settings: `GET /settings/company`, `PATCH /settings/company` (owner/admin; includes `forwardingNumber`), `GET /settings/phones`,
`GET /settings/notifications`, `PATCH /settings/notifications` (owner/admin, stored in `organizations.notificationPrefs`),
`GET /settings/export` (owner; full JSON export without password hashes/tokens), `DELETE /settings/organization`
(owner; body `confirmName` + `password`; soft-delete with 30-day recovery, access ends immediately)

Automations: `GET /automations`, `PATCH /automations/:id` (owner/admin: template, delay 0–300 s, daily limit per number,
quiet hours, working-hours switch, enabled)

Internal: `POST /api/v1/internal/cron` (header `X-Cron-Secret`; sends due automation runs and cleans expired auth rows)

Twilio webhooks (signature required, no JWT): `POST /webhooks/twilio/voice`, `POST /webhooks/twilio/voice-status`,
`POST /webhooks/twilio/message`, `POST /webhooks/twilio/message-status`

`GET /auth/sessions` returns the active refresh sessions of the caller (`current: true` marks the calling session).

All list responses and single objects include `meta.mode` (`demo` or `live`) so the UI can label sample data.

Manual SMS in demo mode returns `409 MESSAGING_NOT_CONFIGURED`. In live mode it is sent through Twilio and stored with the
provider id when Twilio and a connected phone number exist; otherwise `409 PROVIDER_NOT_CONFIGURED` or `409 NO_SENDER`.
Contacts who sent STOP get `409 OPTED_OUT` and no automated or manual SMS.

## Telephony and SMS (Twilio)

Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, optional `TWILIO_MESSAGING_SERVICE_SID`, `WEBHOOK_BASE_URL` (public API URL,
e.g. `https://missedlead-api.vercel.app`) and `CRON_SECRET`. Without Twilio credentials every webhook answers 503 and no SMS is sent.

1. Connect a number to a live organization: `npm run phone:connect -- --email owner@kunde.de --number +4930123456 --forwarding +491701234567`.
2. In Twilio set the Voice webhook to `POST {WEBHOOK_BASE_URL}/webhooks/twilio/voice` and the Messaging webhook to `POST {WEBHOOK_BASE_URL}/webhooks/twilio/message`.
3. Schedule `POST {WEBHOOK_BASE_URL}/api/v1/internal/cron` every minute with header `X-Cron-Secret: $CRON_SECRET` (any scheduler; Vercel Hobby cron runs only daily). Locally the dev server processes due runs every 15 s itself.

Flow: incoming call -> `<Dial>` to the forwarding number (20 s) -> `voice-status`. Answered calls produce no SMS. Missed calls
create a lead and queue one automation run per call (idempotency key, `WebhookEvent` claim). The worker re-checks live mode,
automation enabled, STOP/opt-out, daily limit per number, quiet/working hours, template and sender before sending.
Inbound SMS is stored, STOP/ABMELDEN blocks the number and no automatic reply is sent. Duplicate Twilio deliveries are acknowledged once.

Webhook signatures: every webhook validates `X-Twilio-Signature` against `TWILIO_AUTH_TOKEN` and the public URL; invalid signatures get 403.

## Security

- Read-only demo: with `DEMO_READ_ONLY=true`, every change request (POST, PATCH, DELETE) of a demo organization returns
  `403 DEMO_READ_ONLY`, except signing out and ending one's own other sessions. Changing the shared demo password is
  blocked as well. The web client shows a banner when `organization.readOnly` is true.
- Registration: with `ALLOW_REGISTRATION=false`, `POST /auth/register` returns `403 REGISTRATION_DISABLED` before any
  work is done, unless the request carries a valid organization invite token. Invited organizations start in `live` mode.
- Onboarding by invitation: `npm run invite:create -- --email owner@kunde.de [--org "Firma GmbH"] [--days 14]` creates an
  organization invite and prints the sign-up link (`/invite/<token>`). With `RESEND_API_KEY` set, the link is emailed.
- Team invites: owner/admin create invites in the app; the invited person sets name and password at `/invite/<token>`.
  Without an email provider configured, the API returns the link once to the inviter (`emailSent: false`, `inviteUrl`).
- Password reset: `POST /auth/password/forgot` always answers 202 with the same message (no account enumeration) and
  sends a 1-hour link when email is configured. `POST /auth/password/reset` sets the new password and ends all sessions.
- Throttling: attempts are counted in the `AuthThrottle` table, so all serverless instances share them. A blocked
  request returns `429 TOO_MANY_ATTEMPTS` with a `Retry-After` header before any password hash is computed.
  - Login: failed logins are counted per account email (limit 5) and per client IP (limit 20) in 15 minute windows.
    A successful login clears the account counter.
  - Registration: every valid registration request is counted per client IP (limit 5 per hour), including duplicates.
  - Password change: wrong current passwords are counted per user (limit 5) and per client IP (limit 20) in 15 minute
    windows. A successful change clears the user counter.
- Headers: every response carries `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Strict-Transport-Security` and a restrictive
  `Content-Security-Policy`. Responses under `/api/v1/auth` are sent with `Cache-Control: no-store`.

## Deployment (Vercel + Neon)

The backend runs as a Vercel project (`missedlead-api` in team `missedlead`) from this folder:

- `api/index.ts` is the serverless entry; `vercel.json` builds the app (`npx prisma generate && npm run build`) and sends all paths to the function.
- Database: Neon Postgres from the Vercel Marketplace (`missedlead-db`); `DATABASE_URL` is injected by the integration.
- Required project env vars: `JWT_SECRET`, `CORS_ORIGIN` (set to the web origin, `https://missedlead-web.vercel.app`).
- Deploy with `vercel deploy --prod` from `backend/`. Apply schema changes with `prisma db push` (or migrations) against the Neon URL and `npm run db:seed -- --reset` for demo data.
- The public API is `https://missedlead-api.vercel.app`; the web project proxies `/api/*` to it.

## Scripts

- `npm run dev` – start with reload
- `npm run build` / `npm start` – compile and run
- `npm run typecheck` – TypeScript check
- `npm run db:local` – local PostgreSQL via `embedded-postgres` (data in `.pgdata`)
- `npm run db:push`, `npm run db:seed -- --reset`
- `npm run test:smoke` – API smoke check against a running dev backend on port 4100 (with seeded local data)
- `npm run test:readonly` – starts its own backend on port 4199 with `NODE_ENV=production` defaults and checks read-only demo data and closed registration (needs local Postgres with seeded demo data)
- `npm run test:telephony` – starts its own backend on port 4198 with a local mock Twilio API and checks webhooks, signatures, idempotency, STOP, rate limit, quiet hours, delay and manual SMS (needs local Postgres; no real SMS is sent)
- `npm run invite:create -- --email … --org …` – organization invite link; `npm run phone:connect -- --email … --number …` – connect a Twilio number
- `npm run db:purge -- --days 30` – permanently removes organizations soft-deleted more than N days ago and old auth rows
- CI: `.github/workflows/ci.yml` runs both typechecks, both builds and all three API tests against PostgreSQL on every push
- Privacy and retention: see [../docs/DSGVO.md](../docs/DSGVO.md). Request logs contain method, path, status and duration only.
