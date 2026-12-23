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
- Die Schritte 1–5 stören den Betrieb **nicht**: Die App läuft bis zum Wartungsfenster (Schritt 6) normal weiter.

## Wartungsfenster (Downtime) – vorher lesen

- Das Wartungsfenster beginnt mit dem Kopieren (Schritt 6) und endet, wenn das neue Deployment läuft und geprüft
  ist. Es dauert etwa **10–15 Minuten**. In dieser Zeit ist die App nicht verlässlich nutzbar.
- In dieser Zeit darf **niemand** in der App arbeiten: keine Anmeldung, keine Leads oder Anfragen bearbeiten,
  keine Einstellungen ändern. Alles, was nach der Kopie noch in die alte Datenbank geschrieben wird, geht verloren.
- Neue Anrufe und Leads, die in dieser Zeit eintreffen, können verloren gehen.
- Der GitHub-Workflow **Scheduler** läuft alle 5 Minuten und schreibt in die Datenbank. Am besten vor dem Fenster
  unter GitHub → Actions → Scheduler deaktivieren und danach wieder aktivieren. Sonst kann ein Lauf während des
  Fensters verloren gehen.
- Ruhige Zeit wählen (z. B. abends). Die alte Datenbank bleibt als Rückfallebene unverändert.
- Sicherung (Schritt 3) und Probelauf (Schritt 4) vorher erledigen. Beide schreiben nichts und stören den Betrieb
  nicht.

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

## Schritt 2 – Funktionen nach Frankfurt stellen

Die API soll in Frankfurt laufen. Das geht schon vor dem Umzug der Datenbank; die App nutzt weiter die alte
Datenbank und läuft normal weiter.

1. Vercel → Projekt **missedlead-api** → **Settings → Functions → Function Regions**.
2. Region **Frankfurt, Germany (`fra1`)** wählen und speichern.
3. Projekt neu deployen: **Deployments** → neuestes Production-Deployment → **… → Redeploy**.
4. Prüfen: Auf der Deployment-Seite muss die Funktion in `fra1` laufen.

Die Skripte prüfen die Funktionsregion bei jedem Lauf mit (Projekt-Einstellung und letztes
Production-Deployment). Sie brechen ab, wenn sie nicht `fra1` ist. Dafür brauchen sie `VERCEL_TOKEN` und
`backend/.vercel/project.json` (aus `vercel link`; alternativ `VERCEL_PROJECT_ID` und `VERCEL_TEAM_ID` setzen).
`missedlead-web` liefert nur statische Dateien über das CDN; dort ist keine Region nötig.

## Schritt 3 – Sicherung der alten Datenbank

`npm run db:backup-region` legt eine komprimierte Datei `backend/backups/missedlead-backup-….json.gz` mit allen
Tabellen und Zeilen an, liest sie zur Kontrolle zurück und vergleicht die Zeilenzahl mit der Quelle. Es schreibt
nicht in die alte Datenbank.

Die Sicherung enthält personenbezogene Daten: nicht ins Repository legen (`backend/backups/` ist ignoriert),
nicht weitergeben und nach dem Löschen der alten Datenbank löschen.

Auf deinem Rechner im Ordner `backend/` (oder ich mache das für dich, siehe unten). Verbindungszeichenfolgen sind
Geheimnisse: **nur als Umgebungsvariablen setzen**, nicht in Dateien oder in den Chat schreiben. Beide URLs müssen
**ohne** Pooling sein (`-pooler` darf nicht im Host stehen).

```bash
cd backend
npm install

# Alte, direkte URL (aus backend/.env.local: DATABASE_URL_UNPOOLED; enthält us-east-1)
export SOURCE_DATABASE_URL="postgresql://...us-east-1...neon.tech/neondb?sslmode=require"

npm run db:backup-region
```

Erwartete letzte Zeilen:

```text
Tables: 23, total rows: 1884, file: 103.5 KB
BACKUP OK: backups/missedlead-backup-20261223T150000.json.gz
```

Falls die Datenbank während der Sicherung geändert wird, bricht das Skript ab. Dann in einem ruhigen Moment
noch einmal starten.

Wiederherstellen (falls nötig) in eine **leere** Datenbank:

```bash
export TARGET_DATABASE_URL="postgresql://..."   # leere Datenbank, ohne Pooling
npm run db:restore-region -- backups/missedlead-backup-20261223T150000.json.gz
```

Erwartete letzte Zeile: `RESTORE OK: target matches backup row counts.`

## Schritt 4 – Probelauf ohne Schreiben

Der Probelauf prüft alles, was der echte Lauf prüft, schreibt aber **nichts**: Beide Verbindungen sind
schreibgeschützt, `prisma db push` wird nicht ausgeführt.

```bash
# Neue, direkte URL (aus Vercel: EU_DATABASE_URL_UNPOOLED; enthält eu-central-1)
export TARGET_DATABASE_URL="postgresql://...eu-central-1...neon.tech/neondb?sslmode=require"

npm run db:migrate-region:dry
```

Der Probelauf prüft:

- beide URLs sind gültig und ohne Pooling,
- Verbindung zu beiden Datenbanken und gleiche Postgres-Hauptversion,
- Vercel-Funktionsregion: Projekt und letztes Production-Deployment stehen auf `fra1`,
- Ziel-Schema: frische Datenbank (wird beim echten Lauf angelegt) oder passt zum Quell-Schema,
- Ziel-Datenbank ist leer,
- alle Tabellen, Zeilen und Enums werden gelesen und die Fremdschlüssel-Reihenfolge wird geprüft,
- die alte Datenbank wird nur gelesen.

Erwartete letzte Zeilen (bei frischer Zieldatenbank):

```text
Vercel function region: project fra1; latest production deployment missedlead-….vercel.app: fra1
Target schema: fresh database, 23 of 23 tables not created yet. A real run creates them with "prisma db push" first.
Would copy 1884 rows from 23 tables (enums: source 14, target 0). Backup required by the real run: yes (matched against source row counts).
DRY RUN OK: nothing was written to the source or target database.
```

Der Probelauf bricht ab, wenn das Ziel nicht leer ist oder das Schema abweicht. Nur für lokale Tests ohne Vercel:
`SKIP_VERCEL_CHECK=1` überspringt die Regionsprüfung.

## Schritt 5 – Vercel auf die neue Datenbank umstellen (noch nicht neu deployen)

1. Vercel → Projekt **missedlead-api** → **Settings → Environment Variables**.
2. Alte Werte von `DATABASE_URL` und `DATABASE_URL_UNPOOLED` kurz notieren (für einen Rückweg), dann Werte
   übernehmen:
   - `DATABASE_URL` → Wert von `EU_DATABASE_URL` (gepoolt)
   - `DATABASE_URL_UNPOOLED` → Wert von `EU_DATABASE_URL_UNPOOLED` (direkt)
   - Environments: **Production, Preview, Development**
3. Speichern – **noch nicht neu deployen**.

Das laufende Deployment behält die alten Werte und arbeitet weiter mit der alten Datenbank. Erst ein neues
Deployment nutzt die neuen Werte. So bleibt die App bis zum Wartungsfenster erreichbar.

## Schritt 6 – Wartungsfenster: kopieren, umschalten, prüfen

Vorher: niemand arbeitet in der App, Scheduler ist pausiert, Sicherung und Probelauf sind grün.

1. **Sicherung erneuern und kopieren** (im Ordner `backend/`, mit gesetzten `SOURCE_DATABASE_URL` und
   `TARGET_DATABASE_URL`):

   ```bash
   npm run db:backup-region
   npm run db:migrate-region
   ```

   Der echte Lauf prüft noch einmal Region, Schema, leeres Ziel und die Sicherung. Er verweigert die Kopie, wenn
   die Sicherung älter als 24 Stunden ist oder die Zeilenzahl nicht mehr zur Quelle passt (dann zuerst wieder
   `db:backup-region`). Danach:

   - legt er das Schema im Ziel mit `prisma db push` an,
   - kopiert alle 23 Tabellen in Fremdschlüssel-Reihenfolge in **einer** Transaktion,
   - setzt Zahlenfolgen zurück und vergleicht die Zeilenzahl jeder Tabelle.

   Erwartete letzte Zeile:

   ```text
   Tables: 23, enums: source 14, target 14, total rows: 1884
   MIGRATION OK: target matches source row counts.
   ```

2. **Neu deployen:** Vercel → **missedlead-api** → **Deployments** → neuestes Production-Deployment →
   **… → Redeploy**. Jetzt nutzt die App die neue Datenbank in Frankfurt, die Funktionen laufen in `fra1`.
3. **Prüfen:**
   - `https://missedlead-web.vercel.app` öffnen und mit dem Demo-Konto anmelden
     (`owner@demo.missedlead.de` / `Demo1234!`). Dashboard, Leads und Anfragen müssen die bisherigen Daten zeigen.
   - Anmeldung erzeugt eine neue Sitzung in der neuen Datenbank: Zeilenzahl von `Session` in der neuen Datenbank
     muss sich um 1 erhöht haben.
   - `curl -s https://missedlead-api.vercel.app/api/v1/health`
   - Auf der Deployment-Seite prüfen, dass die Funktion in `fra1` läuft.
4. Scheduler in GitHub wieder aktivieren. Das Wartungsfenster ist beendet.
5. **Rückweg, falls etwas nicht geht:** `DATABASE_URL` und `DATABASE_URL_UNPOOLED` in Vercel auf die notierten
   alten Werte zurücksetzen und neu deployen. Die alte Datenbank ist bis zum Löschen unverändert. Die
   Funktionsregion kann auf `iad1` zurückgestellt werden, muss aber nicht.

## Schritt 7 – Alte Datenbank löschen und Variablen aufräumen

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
5. Sicherung in `backend/backups/` löschen, sobald die neue Datenbank einige Tage stabil läuft.

## Schritt 8 – AVV, Datenschutz und Dokumente anpassen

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
2. Ich hole die `EU_…`-Variablen über die Vercel-CLI in die lokale, ignorierte `.env.local` (Werte erscheinen
   nicht im Chat), erstelle die Sicherung, mache den Probelauf, stelle die Funktionsregion auf `fra1`, kopiere die
   Daten im abgesprochenen Wartungsfenster, stelle `DATABASE_URL`/`DATABASE_URL_UNPOOLED` um, deploye und prüfe
   die Live-App.
3. Nach deinem Okay lösche ich die alte Datenbank bzw. du löschst sie in Vercel, danach passe ich AVV, Datenschutz
   und die Dokumente an.
