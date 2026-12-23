# MissedLead – Architektur und Integrationsplan

Stand: Dezember 2026 · Entwurf, keine Implementierung.

---

## 1. Referenz-Repositories: Prüfung und Verwertbarkeit

| # | Repository | Stack | Lizenz | Verwertung |
|---|---|---|---|---|
| 1 | DevCalebR/callbackcloser | Next.js 14, Prisma, PostgreSQL, Clerk, Twilio, Stripe | **Keine Lizenz** („All rights reserved", Copyright Caleb Rogers) | Nur als Ideenquelle lesen. Kein Code übernehmen. |
| 2 | bluelabelcommerce-cell/missed-call-textback | TypeScript-Serverless (Vercel), Twilio Voice + Messaging | **Keine LICENSE-Datei** → alle Rechte vorbehalten | Nur als Ideenquelle lesen. Kein Code übernehmen. |
| 3 | breatOG/leadrescue | React + Vite, Node/Express, PostgreSQL + Prisma, JWT, Twilio, OpenAI, Stripe | **Keine LICENSE-Datei** → alle Rechte vorbehalten | Nur als Ideenquelle lesen. Kein Code übernehmen. |
| 4 | clawnify/OpenDialer | React + Tailwind, Hono, SQLite, Twilio | **MIT** | Wiederverwendung mit Copyright-Hinweis erlaubt. |
| 5 | twilio-samples/send-receive-sms-messages-javascript | Node, Express, Twilio | **MIT** | Wiederverwendung mit Copyright-Hinweis erlaubt. |

Hinweis: Der Workspace enthält einen Fork von `breatOG/leadrescue` (`4747ky9p2n-cpu/leadrescue`, Branch `freebuff/5ee0db752043eb76badef170`, letzter Commit „Phase 3"). Da Upstream keine Lizenzdatei hat, ist die Rechtslage des Forks ungeklärt. Vor einer kommerziellen Nutzung klären, ob eine schriftliche Erlaubnis vorliegt oder der Code neu geschrieben wird. Die in `docs/` beschriebene Architektur ist davon unabhängig.

### 1.1 Nützliche Funktionen je Repository

**callbackcloser**
- Webhook-Idempotenz über Upsert nach Provider-ID und Unique-Constraints in der Datenbank.
- Twilio-Signaturprüfung „fail closed": ohne konfigurierte Validierung wird abgelehnt.
- Persistenter SMS-Qualifizierungs-Zustand am Lead statt im Prozessspeicher.
- STOP/START/HELP-Behandlung für SMS-Einwilligung.
- Isolierter Simulator/Demo-Modus ohne echte Provider-Aufrufe.
- Billing sperrt Automatisierung, verwirft aber keinen eingehenden Lead.
- Tenant-Prüfung zentral in `business-access`, Protokolle ohne sensible Inhalte.

**missed-call-textback**
- Einfacher Voice-Ablauf: `Dial` zum Chef mit `timeout=20`, `action`-URL für das Ergebnis.
- Auswertung von `DialCallStatus` (no-answer, busy, failed, canceled) → SMS-Rückmeldung.
- Voice-Fallback-URL als Sicherheitsnetz, wenn der primäre Webhook ausfällt.
- Signaturprüfung an jedem Webhook.

**leadrescue**
- Klare Service-Grenzen im Backend: `twilioService`, `aiLeadAgent`, `notificationService`, `emailService`, `tokenService`.
- Mock-Modus, wenn Twilio-/OpenAI-Keys fehlen (gut für Demo).
- Lead-Status-Pipeline, Priorität, manuelle Nachricht, Übergabe KI → Mensch, AI-Zusammenfassung.
- Stripe-Abo, Kundenportal, Nutzungslimits, Einladungen mit Rollen.

**OpenDialer**
- Eine Provider-Adapterdatei (`src/server/twilio.ts`) mit kleiner Oberfläche; Routing getrennt in `inbound.ts`. Ein anderer Anbieter ist später austauschbar.
- Zwei getrennte Twilio-Schlüsselpaare: Account SID + Auth Token (REST und Webhook-Signatur) sowie API Key SID + Secret (Voice-Token).
- EU-Region `ie1`: Call-Verarbeitung und Aufnahmen bleiben in Irland.
- Geschäftszeiten pro Nummer mit eigener Zeitzone.
- Posteingang für verpasste Anrufe mit „erledigt"-Status, Anrufer unbekannt → als Lead speichern und frühere Anrufe zuordnen.
- Telefonnummern auf E.164 normalisieren; CSV-Import meldet abgelehnte Zeilen.

Nicht für MissedLead geeignet: Kaltakquise-Dialer, Browser-Telefonie, Konferenzen/Teams, Aufnahmen (Datenschutz: keine unnötigen Aufnahmen).

**twilio-samples**
- Minimalbeispiel: SMS senden per REST, eingehende SMS mit TwiML beantworten, ngrok für lokale Tests.

---

## 2. Empfohlene Gesamtarchitektur

Kernaussage: **Bubble ist die Oberfläche. Ein eigener Backend-Dienst ist das System of Record für Anrufe, Nachrichten, Automatisierung und Webhooks.** Make ist nur optionale Hilfsverdrahtung.

```
                    ┌──────────────────────────┐
 Kunde ruft an ───► │ Twilio (Region IE1)      │
 Kunde schreibt ──► │ Voice + Messaging        │
                    └─────┬──────────────┬─────┘
              Voice-Webhook, │              │  Status-Callbacks,
              SMS-Webhook    │              │  Delivery-Status
                             ▼              ▼
                    ┌──────────────────────────────────┐
                    │ Backend-Dienst (System of Record)│
                    │ 1 Signatur prüfen (fail closed)  │
                    │ 2 Idempotenz (Unique Keys)       │
                    │ 3 Anruf/Nachricht speichern      │
                    │ 4 Automations-Engine + Queue     │
                    │ 5 Twilio REST aufrufen           │
                    │ 6 Stripe-Webhooks, AI, Export    │
                    └───────┬───────────────┬──────────┘
                            │               │
                 REST-API (JWT, │               │ Jobs (Verzögerung,
                 Org-Scope)     │               │ Wiederholung)
                            ▼               ▼
                    ┌──────────────┐   ┌──────────────┐
                    │ Bubble-App   │   │ Worker/Queue │
                    │ (UI, Login,  │   │ (Delay, Retry│
                    │ Dashboard,   │   │  SMS-Versand)│
                    │ Leads, Team, │   └──────────────┘
                    │ Billing-UI)  │
                    └──────────────┘
```

### 2.1 Warum nicht alles in Bubble + Make?

| Anforderung | Bubble allein | Make allein | Eigener Backend-Dienst |
|---|---|---|---|
| Twilio-Signatur (`X-Twilio-Signature`, HMAC-SHA1 über URL + sortierte Parameter) prüfen | Nicht nativ. Nur per Plugin; Body/Header werden von Bubble verändert | Nicht möglich. Webhook-URL ist ein geteiltes Geheimnis | Ja, Standard |
| Antwort in < 15 s, Verarbeitung asynchron | Eingeschränkt | Ja, aber schwer nachvollziehbar | Ja |
| Idempotenz per Unique-Constraint | Nur über „existiert schon?"-Suche, nicht atomar | Nur über Suchen; Rennen möglich | Ja, Datenbank-Constraint |
| Verzögerter Versand (z. B. 30 s) mit Nachprüfung | Schedule-Workflow möglich | Sleep-Modul, aber teuer pro Lauf | Ja, Queue |
| Stripe-Webhook-Signatur | Nicht nativ | Nicht möglich | Ja |
| Datenexport/-löschung pro Organisation | Aufwendig | Nein | Ja |
| Kosten bei Skalierung | Workload Units steigen stark | Operations pro Lauf | Planbar |

Make ist sinnvoll für unkritische Nebenzweige: E-Mail-Benachrichtigung an den Chef, Slack/Teams, später Google Calendar. Der Kernpfad (Anruf → SMS → Lead) darf nicht von Make abhängen.

### 2.2 Aufteilung der Funktionen

**Bubble (Präsentation)**
- Landing Page, Registrierung, Login, Passwort-Reset.
- Alle Seiten aus der Spezifikation: Dashboard, Calls, Leads, Messages, Automations, Analytics, Team, Settings, Billing.
- Formulare, Filter, Tabellen-/Kartenansicht, Diagramme (Chart-Plugin oder eingebettete Bibliothek), Sprachumschaltung DE/EN.
- Ruft ausschließlich die REST-API des Backends auf (API Connector, serverseitig, damit kein Schlüssel im Browser landet).
- Demo-Kennzeichnung: Jede Antwort mit `mode: "demo" | "live"`; UI zeigt ein Banner, wenn Demo.

**Backend-Dienst (Logik und Daten)**
- Datenbank (PostgreSQL), Migrationen, Mandantentrennung pro Organisation.
- Annahme und Prüfung aller Webhooks (Twilio, Stripe).
- Anruf- und Nachrichtenverarbeitung, SMS-Versand und -Empfang.
- Automations-Engine: Regeln, Geschäftszeiten, Verzögerung, Frequenzgrenzen, Sperrnummern.
- Lead-Erstellung und -Aktualisierung, Benachrichtigungen, Aktivitätsprotokoll.
- Analytics-Aggregation, Export (CSV/JSON), Löschung.
- KI-Aufrufe (OpenAI), später und optional.
- Stripe-Abo-Synchronisation.

**Make (optional)**
- E-Mail/Team-Chat-Benachrichtigungen, Kalender-Anbindung, Reporting-Versand.

**Warum der vorhandene React-Client im Workspace?** Der Fork enthält bereits einen React-Client. Wird Bubble als Oberfläche gewählt, ersetzt Bubble ihn. Wird der React-Client behalten, entfällt Bubble. Beides ist möglich; die Backend-Architektur bleibt gleich. Empfehlung: erst entscheiden, dann nur eine Oberfläche pflegen.

---

## 3. Datenbankstruktur (multi-tenant)

Regel: Jede fachliche Tabelle hat `organization_id NOT NULL`. Jede Abfrage filtert zusätzlich zur ID. Zusätzlich PostgreSQL Row Level Security als zweite Schutzschicht. IDs als UUID. Zeitstempel als `timestamptz` (UTC).

### 3.1 Tabellen aus der Spezifikation (ergänzt)

| Tabelle | Wichtige Felder | Constraints / Indizes |
|---|---|---|
| `organizations` | id, name, email, plan, subscription_status, timezone, locale (Default `de`), country (Default `DE`), mode (`demo`/`live`), created_at, deleted_at | – |
| `users` | id, organization_id, name, email, role (`owner`/`admin`/`employee`), password_hash, email_verified, created_at | unique(organization_id, email), unique(email) |
| `phone_numbers` | id, organization_id, number (E.164), provider, provider_number_id, connection_status (`demo`/`pending`/`connected`/`error`), active, messaging_service_sid | unique(provider_number_id), unique(number) |
| `calls` | id, organization_id, phone_number_id, caller_number, caller_name, direction, call_status (`answered`/`missed`/`busy`/`declined`/`failed`), call_duration, started_at, ended_at, provider_call_id, parent_call_id, is_demo | unique(provider_call_id), index(organization_id, started_at) |
| `leads` | id, organization_id, call_id, name, phone, email, company, description, status (`new`/`contacted`/`callback_scheduled`/`interested`/`converted`/`lost`), assigned_user_id, last_contact_at, next_callback_at, created_at, updated_at | index(organization_id, status), index(organization_id, phone) |
| `messages` | id, organization_id, lead_id, call_id, direction (`in`/`out`), content, provider_message_id, delivery_status (`pending`/`sent`/`delivered`/`failed`/`received`), error_code, timestamp | unique(provider_message_id), index(organization_id, lead_id, timestamp) |
| `automations` | id, organization_id, name, trigger (`call.missed`), message_template_de, message_template_en, enabled, working_hours (jsonb), settings (jsonb), status (`active`/`paused`/`needs_configuration`/`error`) | unique(organization_id, trigger) für die Standard-Automation |
| `subscriptions` | id, organization_id, stripe_customer_id, stripe_subscription_id, plan, status, current_period_end | unique(organization_id), unique(stripe_subscription_id) |
| `notifications` | id, organization_id, user_id, type, message, read, created_at | index(user_id, read) |
| `activity_logs` | id, organization_id, user_id, action, entity_type, entity_id, timestamp | index(organization_id, timestamp) |

### 3.2 Zusätzliche Tabellen (für Sicherheit und Idempotenz)

| Tabelle | Zweck |
|---|---|
| `lead_notes` (id, organization_id, lead_id, user_id, body, created_at) | Interne Notizen, getrennt von Kundendaten |
| `automation_runs` (id, organization_id, automation_id, call_id, lead_id, idempotency_key **unique**, state, reason, scheduled_at, executed_at, error) | Genau ein Lauf pro Anruf und Auslöser; verhindert Doppel-SMS |
| `webhook_events` (id, provider, event_key **unique**, payload_hash, received_at, processed_at, status) | Empfangene Provider-Events; Retries werden erkannt |
| `message_templates` (id, organization_id, name, language, body, is_default) | Vorlagen für den Composer und Automatisierungen |
| `excluded_numbers` (id, organization_id, number, reason) | Sperrnummern für Automatisierungen |
| `usage_counters` (organization_id, period, sms_sent, calls_processed) | Planlimits (z. B. „mehrere Rufnummern" nur im Business-Tarif) |
| `audit_exports` / Deletion-Jobs | DSGVO-Export und -Löschung mit Status |

### 3.3 Regeln

- `mode = demo`: Alle Datensätze tragen `is_demo` oder die Organisation hat `mode = demo`. Demo-Daten werden nie an Twilio oder Stripe gesendet.
- Keine Anrufaufnahmen, keine Transkripte, keine Standortdaten.
- `messages.content` ist personenbezogen. Aufbewahrung konfigurierbar (Vorschlag: 24 Monate, dann Löschung oder Anonymisierung). Protokolle enthalten keine Nachrichtentexte und keine Rufnummern im Klartext.
- Lead-Status-Übergänge nur aus erlaubter Liste; KI-Felder (`ai_summary`, `ai_category`, `ai_priority`, `ai_suggested_action`) liegen getrennt von verifizierten Feldern und werden in der UI als „KI-Vorschlag" markiert.

---

## 4. API-Endpunkte

Alle App-Endpunkte unter `/api/v1`, Authentifizierung per JWT (kurzlebig + Refresh), `organization_id` kommt **immer** aus dem Token, nie aus dem Request-Body. Rollenprüfung pro Route.

### Auth und Konto
- `POST /auth/register` – Organisation + Owner anlegen (oder Organisation erst nach Bestätigung)
- `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`
- `POST /auth/password/forgot`, `POST /auth/password/reset`, `POST /auth/password/change`
- `GET /auth/me`
- `GET /auth/sessions`, `DELETE /auth/sessions/:id`

### Dashboard und Analytics
- `GET /dashboard/kpis?from=&to=`
- `GET /dashboard/activity?limit=`
- `GET /dashboard/pending-actions`
- `GET /analytics/overview?from=&to=&granularity=day|week`
- `GET /analytics/export?from=&to=&format=csv` (nur Kennzahlen, keine erfundenen Umsatzwerte)

### Anrufe
- `GET /calls?status=&from=&to=&phone=&assigned_to=&page=`
- `GET /calls/:id`
- `PATCH /calls/:id` (nur `assigned_user_id`, `follow_up_status`)

### Leads
- `GET /leads?q=&status=&assigned_to=&sort=&page=`
- `POST /leads` (manuell)
- `GET /leads/:id`, `PATCH /leads/:id` (Status, Zuordnung, Felder)
- `POST /leads/:id/notes`, `GET /leads/:id/notes`
- `POST /leads/:id/messages` (manuelle SMS)
- `GET /leads/:id/timeline`

### Nachrichten
- `GET /threads?q=&unread=` (Gruppierung nach Nummer/Lead)
- `GET /threads/:leadId/messages`
- `POST /threads/:leadId/messages`
- `GET /templates`, `POST /templates`, `PATCH /templates/:id`, `DELETE /templates/:id`

### Automatisierungen
- `GET /automations`, `GET /automations/:id`
- `PATCH /automations/:id` (aktiv, Vorlage, Verzögerung, Zeiten, Einstellungen)
- `POST /automations/:id/pause`, `POST /automations/:id/resume`
- `POST /automations/:id/test` (nur Demo: zeigt die Nachricht, sendet nichts)
- `GET /automations/:id/runs?status=`

### Team
- `GET /team`, `POST /team/invites`, `GET /team/invites`, `DELETE /team/invites/:id`
- `POST /invites/:token/accept`
- `PATCH /team/:userId` (Rolle, Deaktivierung), `DELETE /team/:userId`

### Einstellungen
- `GET /settings/company`, `PATCH /settings/company`
- `GET /settings/phone`, `POST /settings/phone/connect`, `POST /settings/phone/disconnect`, `POST /settings/phone/test-webhook`
- `GET /settings/messages`, `PATCH /settings/messages`
- `GET /settings/notifications`, `PATCH /settings/notifications`
- `POST /settings/export`, `POST /settings/delete-request` (DSGVO)

### Abrechnung
- `GET /billing/subscription`, `GET /billing/invoices`
- `POST /billing/checkout` (Stripe Checkout, Preis-ID aus Tarif)
- `POST /billing/portal` (Stripe Billing Portal: Upgrade, Downgrade, Kündigung)
- `PATCH /billing/plan` (nur mit aktivem Stripe-Abo; im Demo-Modus 402)

### Provider-Webhooks (öffentlich, aber signaturgeprüft)
- `POST /webhooks/twilio/voice` – eingehender Anruf, liefert TwiML
- `POST /webhooks/twilio/voice-status` – Ergebnis des Dial (`DialCallStatus`)
- `POST /webhooks/twilio/call-status` – Anrufstatus (initiated, ringing, in-progress, completed)
- `POST /webhooks/twilio/message` – eingehende SMS, liefert TwiML (leer oder Bestätigung)
- `POST /webhooks/twilio/message-status` – Zustellung ausgehender SMS (queued, sent, delivered, undelivered, failed)
- `POST /webhooks/stripe` – Abo-Ereignisse

---

## 5. Twilio-Webhooks: Ablauf im Detail

### 5.1 Anruf wird verpasst

1. Kunde ruft die MissedLead-Nummer der Organisation an. Twilio sendet `POST /webhooks/twilio/voice` mit `CallSid`, `From`, `To`, `CallStatus`.
2. Backend prüft `X-Twilio-Signature`. Dazu wird die **exakte öffentliche URL** und der Auth Token der richtigen Twilio-Unterkonten-Zuordnung verwendet. Fehlt die Konfiguration → 403 (fail closed).
3. Backend sucht `phone_numbers` über `To`. Kein Treffer → TwiML mit Ansage, kein SMS-Versand.
4. Backend legt den Anruf an (`provider_call_id = CallSid`, Status `ringing`) – per Upsert, damit ein Retry nichts doppelt anlegt.
5. Antwort-TwiML: `Dial` auf die Weiterleitungsnummer(n) der Organisation, `timeout` z. B. 15–20 s, `action = /webhooks/twilio/voice-status`. Wichtig: **keine SMS hier**, denn der Anruf kann noch angenommen werden.
6. Twilio ruft `voice-status` mit `DialCallStatus`:
   - `completed` → Anruf `answered`, Dauer in `call_duration`, keine Automation.
   - `no-answer`, `busy`, `failed`, `canceled` → Anruf `missed` (Abbildung auf die Statuswerte der Spezifikation), dann Automation.
   - Twilio-Retry oder doppelte Zustellung → gleicher `CallSid`, UPSERT, kein zweiter Lauf.
7. `call-status` (`completed`) liefert die endgültige Dauer und aktualisiert den Datensatz.

### 5.2 Eingehende SMS

1. Kunde antwortet an die Geschäftsnummer. Twilio sendet `POST /webhooks/twilio/message` mit `MessageSid`, `From`, `To`, `Body`, `NumSegments`.
2. Signatur prüfen. `MessageSid` unique → doppelte Zustellung wird verworfen (200 zurückgeben, nicht erneut verarbeiten).
3. Lead über `From` + Organisation finden oder anlegen; Nachricht mit Status `received` speichern; `last_contact_at` setzen.
4. STOP/ABMELDEN/HILFE wortunabhängig auswerten: Nummer sperren, keine automatischen Antworten mehr.
5. Antwort per leerem TwiML (`<Response/>`) oder kurzer Bestätigung. Inhaltliche Antworten kommen aus dem Composer oder später von KI. **Keine Werbeinhalte.**
6. Benachrichtigung an zugewiesenen Mitarbeiter bzw. alle bei „unassigned".

### 5.3 Ausgehende SMS

- Versand über Twilio REST (`Messages.create`) mit `StatusCallback = /webhooks/twilio/message-status`.
- `provider_message_id = MessageSid`; `message-status` aktualisiert `queued → sent → delivered` oder `failed` (mit `ErrorCode`).
- Bei `failed` / `undelivered`: Benachrichtigung an Owner/Admin und Eintrag unter „Pending actions".
- Immer über eine Twilio Messaging Service (Fallback, Opt-out, Sender-Pool).

### 5.4 Deutsche Nummern und SMS

- Für **zwei-Wege-SMS** (Rückmeldung nötig) eine SMS-fähige **+49-Nummer** verwenden. Alphanumerische Absenderkennungen sind in Deutschland erlaubt, aber **nur einseitig**; Antworten kommen nicht an. Sie scheiden für MissedLead aus.
- Zeichenlänge: 160 Zeichen im GSM-Zeichensatz, 70 Zeichen bei Unicode (z. B. Emoji). Vorlagen kurz halten.
- Messaging Service bündeln, damit Status-Callbacks und Opt-out zentral laufen.
- Für EU-Datenresidenz Twilio-Region **IE1** (Irland) nutzen; SMS-Inhalte und Rufnummern werden dann in der EU verarbeitet. Nummern müssen ggf. auf Inbound-Region Irland umgestellt werden.

---

## 6. Doppelte Anrufereignisse verhindern (Idempotenz)

Twilio, Stripe und Make wiederholen Zustellungen; Netzwerkfehler erzeugen Doppel. Drei Ebenen:

1. **Empfang**: Tabelle `webhook_events` mit `event_key = provider + ":" + MessageSid/CallSid + ":" + Eventtyp`. `INSERT ... ON CONFLICT DO NOTHING`. Wurde der Schlüssel schon verarbeitet → 200 zurückgeben und Ende.
2. **Daten**: Unique-Constraints auf `calls.provider_call_id`, `messages.provider_message_id`, `leads(organization_id, call_id)` (ein Lead pro Anruf). Schreibvorgänge als UPSERT, nicht als „erst prüfen, dann schreiben".
3. **Seiteneffekt**: Vor dem SMS-Versand Zeile in `automation_runs` mit `idempotency_key = organization_id + ":" + call_id + ":call.missed"` einfügen. Nur wenn das Einfügen gelingt, wird gesendet. Vor dem eigentlichen Versand (nach der Verzögerung) erneut prüfen:
   - Automation noch aktiv?
   - Lead hat inzwischen geantwortet oder wurde storniert?
   - Nummer gesperrt, Frequenzlimit erreicht, außerhalb der Regeln?
   - Verzögerung abgelaufen?

Zusätzlich:
- Zwei parallele Status-Callbacks zum selben Anruf: `UPDATE calls SET call_status='missed' WHERE provider_call_id=? AND call_status NOT IN ('missed','answered') RETURNING id`. Nur eine Anfrage bekommt eine Zeile zurück und startet die Automation.
- Webhook-Antwort schnell (200 nach Speichern und Einreihen), Versand asynchron im Worker. Sonst bricht Twilio nach ~15 s ab und wiederholt.
- Ausgehende SMS an die eigene Nummer oder zwischen zwei MissedLead-Nummern werden ignoriert (Schleifenschutz).
- Fehler werden gespeichert (`automation_runs.error`) und mit Backoff wiederholt; nach N Versuchen Status `error` und Hinweis in der UI.

---

## 7. Automatisierungs-Engine

Ablauf bei `call.missed`, idempotent (siehe Abschnitt 6):

1. Organisation im Modus `live`? Sonst Demo-Ende.
2. Automation vorhanden und `enabled`? Sonst Lauf `skipped: disabled`.
3. Rufnummer verbunden und SMS-fähig? Sonst `skipped: no_sender`.
4. Anrufer nicht in `excluded_numbers`, keine Sperre (STOP), kein Opt-out?
5. Frequenzgrenze: max. X Nachrichten pro Nummer pro Tag/Monat (z. B. 1 pro 24 h) nicht überschritten?
6. Kein früherer Lauf für diesen Anruf (Unique Key).
7. Geschäftszeiten/Ruhezeiten: Regeln der Organisation (immer antworten, nur innerhalb der Zeiten, außerhalb mit anderer Vorlage).
8. Lauf mit `state = queued`, `scheduled_at = now + delay` (Standard z. B. 30 s, konfigurierbar 0–300 s).
9. Worker: Vorlage in Landessprache der Organisation wählen, Platzhalter füllen (Firmenname, bei Bedarf Name), Lauf auf `sending` setzen (atomar), Twilio aufrufen, Nachricht speichern, Lauf `sent` oder `failed`.
10. Lead anlegen oder aktualisieren (Status `new` oder bestehender Lead aktualisieren), Aktivitätsprotokoll, Benachrichtigung an zuständigen Mitarbeiter.

Status der Automation: `active`, `paused`, `needs_configuration` (z. B. keine Nummer, keine Vorlage, kein Provider), `error` (letzter Lauf fehlgeschlagen).

---

## 8. Sicherheit, Rollen, DSGVO

- **Mandantentrennung**: `organization_id` aus dem Token; jede Abfrage mit Filter; optional RLS. API-Tests müssen Zugriffe auf fremde IDs ablehnen (404, nicht 403, um Existenz nicht zu verraten).
- **Rollen**: Owner (alles, Billing, Löschen), Admin (Leads, Team, Anrufe, Automationen), Employee (nur zugewiesene Leads und deren Nachrichten).
- **Webhooks**: Twilio-Signatur und Stripe-Signatur erforderlich; ohne gültige Signatur 403. Keine Autorisierung über URL-Geheimnis.
- **Geheimnisse**: ausschließlich in Umgebungsvariablen des Backends; nie in Bubble-Datenbank, nie im Client. Twilio-Unterkonten pro Organisation oder eine zentrale Zuordnung über `phone_numbers.provider_number_id`.
- **Protokolle**: strukturiert, ohne Nachrichteninhalt und ohne Rufnummer; Zweck und Aufbewahrung dokumentiert.
- **DSGVO**: Auftragsverarbeitungsverträge mit Twilio, Stripe, OpenAI, Bubble und Make; Datenresidenz EU (Twilio IE1, Server in der EU); Auskunft/Export und Löschung pro Organisation; Löschkonzept; keine Aufnahmen; Datensparsamkeit. Rechtsgrundlage für die Rückruf-SMS und Einhaltung von § 7 UWG (Werbung) vor dem Start juristisch prüfen. Twilio verlangt zudem informierte Einwilligung für A2P-Nachrichten; bei antwortender Transaktions-SMS auf einen eigenen Anruf ist das zu dokumentieren.
- **Demo vs. Live**: `organizations.mode`. Demo sendet nichts, zeigt Beispieldaten mit klarem Hinweis. Kein „simuliert erfolgreich" für echte Anrufe, SMS oder Zahlungen.

---

## 9. KI (später, optional)

- Ein Dienst `aiService` mit Aufgaben: Zusammenfassung, Kategorie, Priorität, Antwortvorschlag, nächster Schritt, Notizentwurf.
- Eingabe: nur der Text der Kundenanfrage und die letzten Nachrichten. Keine Rufnummern, keine Namen an das Modell geben.
- Ausgabe wird getrennt gespeichert und als „KI-Vorschlag – nicht geprüft" angezeigt.
- KI darf keine Termine, Preise oder Leistungen zusagen. Versand nur nach Freigabe durch Mitarbeiter oder über feste Vorlagen.
- Fehlt der OpenAI-Schlüssel oder ist die Funktion deaktiviert, bleibt alles manuell nutzbar. Keine automatische KI-Antwort im MVP.

---

## 10. Billing

- Tarife Starter 29 €, Professional 59 €, Business 99 € als Stripe-Preise. Preis-IDs im Backend, nicht im Client.
- Stripe Checkout für Abschluss, Billing Portal für Upgrade/Downgrade/Kündigung.
- `POST /webhooks/stripe` mit Signaturprüfung aktualisiert `subscriptions` und `organizations.plan/subscription_status`.
- Planlimits über `usage_counters` (Rufnummern, Mitarbeiter, Automatisierungsregeln). Limit erreicht → Automatisierung pausiert mit Status `needs_configuration`, eingehende Leads bleiben erhalten.
- Im Demo-Modus: keine Zahlung, Umschaltknopf zeigt Tarifvergleich; Checkout gibt 402 zurück.

---

## 11. Bauphasen

1. Backend-Grundgerüst: Organisationen, Nutzer, Rollen, JWT, DB-Schema, Demo-Datensatz, API für Dashboard/Leads/Calls/Messages.
2. Bubble-Oberfläche gegen diese API (oder Entscheidung für den React-Client).
3. Twilio-Anbindung im Demo-Modus testen, dann Live: Rufnummer verbinden, Webhooks setzen, Signaturprüfung, Status-Callbacks.
4. Automatisierungs-Engine mit Queue, Verzögerung, Idempotenz, Frequenzgrenzen.
5. Stripe, Analytics, Export/Löschung, Team, Einstellungen.
6. KI als letzte, optionale Stufe.

## 12. Offene Entscheidungen vor der Umsetzung

1. Oberfläche: Bubble neu bauen oder vorhandenen React-Client im Workspace weiterführen?
2. Backend: eigener Dienst (Node/Express oder Serverless) – Sprache/Hosting festlegen.
3. Twilio: ein Hauptkonto mit Unterkonten pro Organisation oder eine zentrale Nummernsammlung?
4. Wird Make für Benachrichtigungen/Kalender eingesetzt oder direkt im Backend gelöst?
