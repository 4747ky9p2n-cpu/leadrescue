# Neon-Datenbank nach Frankfurt (EU) umziehen

Ziel: Datenbank und API laufen in der EU. Danach stimmen AVV und Datenschutzerklärung: Neon steht in
`eu-central-1` (Frankfurt), die Vercel-Funktionen laufen in `fra1` (Frankfurt).

**Stand vor dem Umzug (geprüft am 23.12.2026):**

| | Aktuell | Ziel |
|---|---|---|
| Neon-Projekt | `missedlead-db`, `us-east-1` (N. Virginia, USA) | neues Projekt `missedlead-db-eu`, `aws-eu-central-1` (Frankfurt) |
| Postgres | 18.7 | 18 |
| Datenbank | `neondb`, 11 MB, 23 Tabellen | Kopie mit gleichen Daten |
| Vercel-Funktionen `missedlead-api` | `iad1` (Washington, USA) | `fra1` (Frankfurt) |
| Team-Tarif | Hobby (eine Funktionsregion wählbar) | — |

**Wichtig zu wissen:**

- Neon kann die Region eines bestehenden Projekts **nicht** ändern. Es braucht ein neues Projekt mit neuer
  Verbindungsadresse; alle Daten werden kopiert.
- Die aktuelle Datenbank kommt aus der Neon-Integration in Vercel (Abrechnung über Vercel). Wir legen die neue
  Datenbank genauso an. Wegen der bereits vergebenen Variablennamen (`DATABASE_URL` usw.) bekommt die neue
  Datenbank zuerst das Präfix `EU` (`EU_DATABASE_URL`, `EU_DATABASE_URL_UNPOOLED`).
- Die alte Datenbank bleibt während des Umzugs unangetastet. Erst wenn die App mit der neuen läuft, wird die alte
  gelöscht.
- **Wartungsfenster:** Der Umzug dauert etwa 10–15 Minuten. In dieser Zeit niemanden in der App arbeiten lassen,
  sonst gehen Änderungen verloren, die nach der Kopie noch in die alte Datenbank geschrieben werden.

## Schritt 1 – Neue Datenbank in Frankfurt anlegen

1. Vercel-Dashboard öffnen: Team **missedlead** → **Storage** (oder **Integrations → Neon → Manage**).
2. Neue Neon-Datenbank anlegen (bei Neon „Install“/„Create“).
3. Einstellungen:
   - **Resource Name:** `missedlead-db-eu`
   - **Region:** Frankfurt, Germany (`eu-central-1` / `aws-eu-central-1`)
   - **Postgres-Version:** 18 (gleich wie bisher)
   - **Auth:** **Off** (die App hat eine eigene Anmeldung; Neon Auth wird nicht genutzt)
   - **Realtime:** Off
4. **Connect a Project:**
   - Projekt: **`missedlead-api`**
   - Environments: **Production, Preview, Development**
   - „Create database branch for deployment“: **nichts anhaken**
   - **Custom Prefix:** `EU` (wichtig, sonst schlägt das Verbinden fehl)
5. **Create** klicken und warten, bis die Datenbank verfügbar ist.

Danach hat das Vercel-Projekt `missedlead-api` zusätzliche Variablen: `EU_DATABASE_URL` (gepoolt) und
`EU_DATABASE_URL_UNPOOLED` (direkt).

## Schritt 2 – Daten kopieren

Das Skript `backend/scripts/migrate-db.mjs` erledigt alles ohne `pg_dump`:

- erstellt das Schema in der neuen Datenbank mit `prisma db push`,
- prüft, dass die neue Datenbank leer ist,
- kopiert alle 23 Tabellen in Fremdschlüssel-Reihenfolge in einer Transaktion,
- setzt Zahlenfolgen zurück und vergleicht die Zeilenzahl jeder Tabelle.

Verbindungszeichenfolgen sind Geheimnisse: **nur als Umgebungsvariablen setzen**, nicht in Dateien oder in den Chat
schreiben. Beide URLs müssen **ohne** Pooling sein (`-pooler` darf nicht im Host stehen).

Auf deinem Rechner im Ordner `backend/` (oder ich mache das für dich, siehe unten):

```bash
cd backend
npm install

# Alte, direkte URL (aus backend/.env.local: DATABASE_URL_UNPOOLED; enthält us-east-1)
export SOURCE_DATABASE_URL="postgresql://...us-east-1...neon.tech/neondb?sslmode=require"

# Neue, direkte URL (aus Vercel: EU_DATABASE_URL_UNPOOLED; enthält eu-central-1)
export TARGET_DATABASE_URL="postgresql://...eu-central-1...neon.tech/neondb?sslmode=require"

node scripts/migrate-db.mjs
```

Erwartete letzte Zeile:

```text
Tables: 23, enums: source 14, target 14, total rows: 1884
MIGRATION OK: target matches source row counts.
```

Das Skript bricht ab, wenn die Ziel-Datenbank nicht leer ist, die Postgres-Hauptversion abweicht oder eine
Zeilenzahl nicht passt. Es schreibt nichts in die alte Datenbank. Ein zweiter Lauf gegen eine bereits gefüllte
Ziel-Datenbank wird abgelehnt.

## Schritt 3 – Vercel auf die neue Datenbank umstellen

1. Vercel → Projekt **missedlead-api** → **Settings → Environment Variables**.
2. Werte aus den `EU_…`-Variablen übernehmen:
   - `DATABASE_URL` → Wert von `EU_DATABASE_URL` (gepoolt)
   - `DATABASE_URL_UNPOOLED` → Wert von `EU_DATABASE_URL_UNPOOLED` (direkt)
   - Environments: **Production, Preview, Development**
3. Speichern.
4. **Neu deployen:** Projekt → **Deployments** → neuestes Deployment → **… → Redeploy** (Änderungen an
   Umgebungsvariablen wirken nur bei einem neuen Deployment). Alternativ einen Commit auf `main` pushen.

Die alten Variablen (`POSTGRES_*`, `NEON_*`, `EU_*`) bleiben vorerst stehen; die App nutzt nur `DATABASE_URL`.
`DATABASE_URL_UNPOOLED` brauchen nur Skripte/Wartung.

## Schritt 4 – Funktionen nach Frankfurt stellen

1. Vercel → Projekt **missedlead-api** → **Settings → Functions → Function Regions**.
2. Region **Frankfurt, Germany (`fra1`)** wählen und speichern.
3. Projekt neu deployen (Redeploy).
4. Auf der Deployment-Seite prüfen, dass die Funktion in `fra1` läuft.

`missedlead-web` liefert nur statische Dateien über das CDN; dort ist keine Region nötig.

## Schritt 5 – Prüfen

1. `https://missedlead-web.vercel.app` öffnen und mit dem Demo-Konto anmelden
   (`owner@demo.missedlead.de` / `Demo1234!`). Dashboard, Leads und Anfragen müssen die bisherigen Daten zeigen.
2. Anmeldung erzeugt eine neue Sitzung in der neuen Datenbank: Zeilenzahl von `Session` in der neuen Datenbank
   muss sich um 1 erhöht haben (am einfachsten mit `npm run db:purge`-Umgebung oder einem SQL-Client).
3. Live-API prüfen (Beispiel):
   ```bash
   curl -s https://missedlead-api.vercel.app/api/v1/health
   ```
4. Wenn etwas nicht geht: `DATABASE_URL` und `DATABASE_URL_UNPOOLED` zurück auf die alten Werte setzen und neu
   deployen. Die alte Datenbank ist bis zum Löschen unverändert.

## Schritt 6 – Alte Datenbank löschen und Variablen aufräumen

Frühestens wenn die App einige Tage stabil mit der neuen Datenbank läuft:

1. Vercel → **Storage** → **missedlead-db** → **Settings** → **Delete Database**. Das löscht das alte
   Neon-Projekt in `us-east-1`. Neon hält ein gelöschtes Projekt 7 Tage zur Wiederherstellung; danach sind die Daten
   in den USA endgültig weg. Mit dem Löschen verschwinden auch die alten Variablen (`POSTGRES_*`, `NEON_*`).
2. Prüfen, ob `DATABASE_URL` und `DATABASE_URL_UNPOOLED` noch im Projekt **missedlead-api** stehen. Falls nicht,
   die Werte aus `EU_DATABASE_URL` / `EU_DATABASE_URL_UNPOOLED` erneut unter diesen Namen anlegen (Production,
   Preview, Development).
3. Optional aufräumen: `EU_*`-Variablen löschen, wenn `DATABASE_URL` und `DATABASE_URL_UNPOOLED` gesetzt sind.
   Neue Datenbank alternativ ohne Präfix verbinden (trennen und neu verbinden) – nicht nötig, die App liest nur
   `DATABASE_URL`.
4. Neu deployen und noch einmal anmelden/testen.

## Schritt 7 – AVV, Datenschutz und Dokumente anpassen

Erst **nach** dem Löschen der alten Datenbank sind diese Angaben korrekt:

- `docs/AVV.md`: Anlage 3 Neon → „Neon Inc., USA; Verarbeitung in Frankfurt (aws-eu-central-1), EU“, Vercel →
  Funktionen in Frankfurt (`fra1`); Hinweis zur US-Datenbank entfernen; § 11 Drittländer nur noch für optionale
  Dienste (Resend, Google, OpenAI, Twilio, Stripe) nennen.
- Datenschutzseite (`web/src/pages/LegalPages.tsx` / `web/src/lib/legal.ts`): Hosting-Abschnitt auf EU-Region
  (Frankfurt) und Auftragsverarbeiter aktualisieren.
- `docs/DSGVO.md`, `docs/RECHT.md`, `backend/README.md`: Region und Umzugsstand eintragen.

## Was danach noch in Drittländern bleibt

Auch nach dem Umzug können Daten die EU verlassen, wenn die jeweilige Funktion genutzt wird:

| Dienst | Wann | Garantie |
|---|---|---|
| Resend (USA) | E-Mail-Versand (Einladungen, Passwort-Reset, Erinnerungen) | DPF/SCC |
| Stripe (Irland/USA) | kostenpflichtige Tarife | SCC/DPF |
| Google/Gmail (USA) | nur wenn Konto verbunden | DPF/SCC |
| OpenAI (USA) | nur wenn KI aktiv | DPF/SCC |
| Twilio (Irland/USA) | nur wenn Nummer verbunden | DPF/SCC |

Das muss in AVV und Datenschutzerklärung weiterhin offen stehen.

## Ich kann die Schritte für dich machen

1. Du legst nur **Schritt 1** in Vercel an (neue Datenbank `missedlead-db-eu` mit Präfix `EU`) und sagst Bescheid.
2. Ich hole die `EU_…`-Variablen über die Vercel-CLI in die lokale, ignorierte `.env`-Datei (Werte erscheinen nicht
   im Chat), kopiere die Daten mit dem Skript, stelle `DATABASE_URL`/`DATABASE_URL_UNPOOLED` und die Funktionsregion
   um, deploye und prüfe die Live-App.
3. Nach deinem Okay lösche ich die alte Datenbank bzw. du löschst sie in Vercel, danach passe ich AVV, Datenschutz
   und die Dokumente an.
