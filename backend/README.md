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

Analytics: `GET /analytics/overview?from=&to=` (real aggregates in range, default last 30 days; employees see their own data)

Billing: `GET /billing` (plan, usage, limits, plan catalog), `POST /billing/checkout` (owner, plan; demo answers 402
`PAYMENT_NOT_AVAILABLE`), `POST /billing/portal` (owner); `POST /webhooks/stripe` (raw body, Stripe signature required)

AI (optional): `POST /leads/:id/suggest-reply` (stores the suggestion on the lead as `aiSuggestedAction`; returns 409
`AI_NOT_CONFIGURED` without `OPENAI_API_KEY`; only redacted message texts, status and request text are sent — names,
phone numbers and email addresses are replaced before the request; nothing is sent automatically)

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
   The included GitHub Actions workflow `.github/workflows/scheduler.yml` does this without an extra service: add the
   repository secret `CRON_SECRET` (same value as in Vercel); optional repository variable `CRON_URL` (default
   `https://missedlead-api.vercel.app/api/v1/internal/cron`). GitHub starts scheduled workflows only about every
   5 minutes, so each scheduled job calls the endpoint once per minute for 6 minutes. Manual start: Actions →
   Scheduler → Run workflow (one call). Scheduled workflows pause after 60 days without repository changes.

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

## Billing (Stripe) and AI (OpenAI)

- Stripe: set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_PROFESSIONAL`,
  `STRIPE_PRICE_BUSINESS`. Point Stripe webhooks to `POST {WEBHOOK_BASE_URL}/webhooks/stripe`
  (events `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.payment_failed`).
  Invited live organizations start with a 2-hour free trial (`Organization.trialEndsAt`, status `trialing`). After the
  trial ends without an active plan, write requests return `402 TRIAL_EXPIRED`; reading and the billing/checkout routes
  stay available. Existing live organizations created before the trial field was added get `createdAt + 2 hours` as a
  one-time backfill. One free trial per business: `TrialClaim` stores a key per business e-mail domain (free mail
  providers use the full address); a new organization of a known business starts with an expired trial and must book a
  plan right away. About 30 minutes before a trial ends, the scheduler sends one reminder e-mail to active owners
  (`trialReminderSentAt` prevents duplicates; skipped while RESEND_API_KEY is missing). Without keys the billing page
  reports that billing is not configured; no payment is ever simulated. Plan limits
  (members, phone numbers, automations) come from `PLAN_CATALOG` in `src/lib/stripe.ts`; team invites enforce the member limit.
- OpenAI (optional): set `OPENAI_API_KEY` and optionally `OPENAI_MODEL` (default `gpt-4o-mini`). Suggestions are shown as
  "KI-Vorschlag – nicht geprüft" and are never sent automatically. Without a key the manual workflow stays unchanged.
- Google (optional, customer requests from Gmail): create an OAuth client (Web application) in Google Cloud, enable the
  Gmail API and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI`
  (`{WEBHOOK_BASE_URL}/api/v1/integrations/google/callback`; required as an authorized redirect URI in Google Cloud).
  Owners/admins connect the account in the app (Anfragen → Google-Konto verbinden). The read-only Gmail scope is used
  to load inbox mails of the last 7 days, store them as `CustomerRequest` rows (with `OPENAI_API_KEY`: AI summary, category
  and priority from redacted text) and assign them to team members. The scheduler endpoint syncs connected inboxes
  every few minutes; `/requests` lists, searches (`?q=`), filters by status, assigns and updates them (`PATCH /requests/:id`).
  `/auth/me` returns `newRequests` for the menu counter. Without Google credentials the
  connect button reports that Google is not configured. Inbound SMS requests need a connected Twilio number first.
  The Google refresh token is stored encrypted (AES-256-GCM, `v1:` format) via `src/lib/secrets.ts`. Set
  `TOKEN_ENCRYPTION_KEY` (32 random bytes as hex or base64, e.g. `openssl rand -hex 32`) in production; without it a key
  derived from `JWT_SECRET` is used. Changing the key requires reconnecting the Google account.
- `/auth/me` returns `features: { ai, billing, email, telephony }` so the web UI only offers controls that work on this server.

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
- `npm run test:billing` – starts its own backend on port 4197 with local mock Stripe and OpenAI APIs and checks analytics, checkout/portal, Stripe webhooks, subscription sync and AI suggestion redaction (needs local Postgres; no real payment or AI call is made)
- `npm run test:trial` – starts its own backend on port 4196 with local mock Google/Gmail, Stripe and OpenAI APIs and checks one trial per business, `402 TRIAL_EXPIRED` write locks, encrypted Google refresh token, mail sync, request assignment and status changes (needs local Postgres; no real external call is made)
- `npm run invite:create -- --email … --org …` – organization invite link; `npm run phone:connect -- --email … --number …` – connect a Twilio number
- `npm run db:purge -- --days 30` – permanently removes organizations soft-deleted more than N days ago and old auth rows
- Region move to the EU (see [../docs/NEON-UMZUG.md](../docs/NEON-UMZUG.md)): `npm run db:backup-region` – writes a verified backup of the source (`SOURCE_DATABASE_URL`, unpooled) to `backups/*.json.gz`; `npm run db:restore-region -- <backup file>` – restores a backup into an empty target (`TARGET_DATABASE_URL`); `npm run db:migrate-region:dry` – read-only dry run of the copy (`SOURCE_DATABASE_URL`, `TARGET_DATABASE_URL`); `npm run db:migrate-region` – copies the whole database to the empty target after checking `VERCEL_TOKEN` function region `fra1` and a fresh backup
- CI: `.github/workflows/ci.yml` runs both typechecks, both builds and all four API tests against PostgreSQL on every push
- Privacy and retention: see [../docs/DSGVO.md](../docs/DSGVO.md). Request logs contain method, path, status and duration only.
