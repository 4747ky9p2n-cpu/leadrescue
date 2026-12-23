# MissedLead Web (Phase 2)

React client for the MissedLead backend. German default, English switchable.

- React 19, TypeScript, Vite 6, Tailwind CSS 4, React Router 7, Recharts, lucide-react
- Calls the backend through the Vite dev proxy (`/api` → `http://localhost:4100`)

## Start

```bash
# terminal 1: database + backend (see ../backend/README.md)
cd backend && npm run db:local
cd backend && npm run dev

# terminal 2: web client
cd web
npm install
npm run dev            # http://localhost:3000
```

Demo login: `owner@demo.missedlead.de` / `Demo1234!` (button "Demo-Zugangsdaten einsetzen").

Optional: `VITE_PROXY_TARGET` overrides the backend target for the dev proxy.

## Pages (this phase)

| Route | Page |
|---|---|
| `/login` | Login with demo access |
| `/` | Dashboard: 6 KPIs, date ranges (today, 7/30/90 days, custom), 4 charts, pending actions, activity feed |
| `/calls` | Call list with filters (status, period, number, employee), pagination, detail drawer with assignment and follow-up status |
| `/leads` | Lead list with search, status tabs, assignment filter, sorting, table/card view, "New lead" dialog |
| `/leads/:id` | Lead detail: status, assignment, callback date, contact data, original call, timeline, notes |
| `/messages` | Messages: thread list (search, unread filter, pagination), conversation with load earlier, template picker that fills the reply field |
| `/team` | Team: role overview, member list, role change for admins/employees (owner only); inviting is not built yet |
| `/settings` | Settings: company data, phone numbers (read-only), notification preferences, message templates (CRUD), password and active sessions |

Navigation items for Automations, Analytics and Billing point to a clearly marked placeholder.

## Behaviour notes

- Demo data is labelled in the top bar ("Demo-Modus · Beispieldaten").
- Message sending is not shown as a working control: the lead detail shows a note that sending requires a connected SMS provider, and the reply box on the messages page keeps its send button disabled in demo mode (the template picker only fills the text field).
- Settings and team role changes are only editable for owners (settings: owners and admins); employees and admins see the read-only state.
- Employees cannot assign leads or calls; those controls are read-only for them.
- Auth tokens are stored in `localStorage`; a 401 triggers one refresh attempt, then logout.

## Deployment (Vercel)

The web client is deployed as project `missedlead-web` in team `missedlead`: <https://missedlead-web.vercel.app>.
`vercel.json` sends `/api/*` to the backend project `https://missedlead-api.vercel.app` and all other paths to `/index.html` (client-side routing).
Local development still uses the Vite proxy to `http://localhost:4100`.

## Scripts

- `npm run dev` – dev server on port 3000
- `npm run typecheck` – TypeScript check
- `npm run build` – type check and production build into `dist/`
