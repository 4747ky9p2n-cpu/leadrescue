# Datenschutz und Betrieb (Entwurf)

> **Hinweis:** Dieses Dokument ist ein technischer Entwurf und ersetzt keine Rechtsberatung.
> Vor dem ersten echten Kunden und vor dem Versand echter SMS muss es rechtlich geprüft werden.

## 1. Rollen und Datenarten

MissedLead verarbeitet für jeden Kundenbetrieb (Organisation) personenbezogene Daten von
Anrufern und Mitarbeitern. Der Kundenbetrieb ist Verantwortlicher für die Daten seiner Anrufer
und Mitarbeiter; der Betreiber von MissedLead ist Auftragsverarbeiter (AVV nach Art. 28 DSGVO
mit jedem Kundenbetrieb schließen; Vorlage: [AVV.md](AVV.md)).

| Datenkategorie | Beispiele | Zweck | Speicherort |
|---|---|---|---|
| Anruferdaten | Rufnummer, Name (falls übermittelt), Anrufzeit, Dauer, Anrufstatus | Rückruf, Lead-Verwaltung | Neon Postgres (EU-Region wählen), Twilio (IE1) |
| Nachrichteninhalte | SMS-Text, Richtung, Status | Beantwortung von Anfragen | Neon Postgres, Twilio (IE1) |
| Stammdaten Kundenbetrieb | Firmenname, E-Mail, Zeitzone, Weiterleitungsnummer | Vertrag, Betrieb | Neon Postgres |
| Mitarbeiterkonten | Name, E-Mail, Rolle, Passwort-Hash | Anmeldung, Zugriff | Neon Postgres |
| Zahlungsdaten | Kunden-ID, Abo-Status (keine Kartendaten) | Abrechnung | Neon Postgres, Stripe |
| Protokolle | Aktivitätsprotokoll (Aktion, Entität, Zeitpunkt), technische Request-Logs (Methode, Pfad, Status, Dauer) | Nachvollziehbarkeit, Fehlersuche | Neon Postgres, Hosting-Logs (Vercel) |

**Nicht verarbeitet:** Anrufaufnahmen, Gesprächsinhalte, Standortdaten. Es gibt keine Aufnahmen.

## 2. Rechtsgrundlagen

- **Rückruf-SMS nach verpasstem Anruf:** berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO) an der
  Beantwortung einer geschäftlichen Anfrage; die konkrete Zulässigkeit nach § 7 UWG ist vor dem
  Start juristisch zu prüfen und zu dokumentieren. Empfehlung: nur für Betriebe mit erkennbar
  geschäftlichem Anrufkontext und mit kurzem, transaktionalem Text.
- **STOP/ABMELDEN:** wird sofort und wortunabhängig umgesetzt (Rufnummer gesperrt, keine weiteren
  automatischen oder manuellen SMS). Einwilligungsnachweise und Widersprüche sind dokumentiert.
- **Vertragserfüllung:** Konto- und Abrechnungsdaten (Art. 6 Abs. 1 lit. b DSGVO).
- **Sicherheit:** Schutz vor Missbrauch, Login-Sperren (Art. 6 Abs. 1 lit. f DSGVO).

## 3. Auftragsverarbeiter und Empfänger

| Dienst | Zweck | Ort / Region | AVV erforderlich |
|---|---|---|---|
| Vercel | Hosting von Web-App und API | EU-Region bevorzugt; Drittlandtransfer nur mit SCC | ja |
| Neon | PostgreSQL-Datenbank | EU-Region (z. B. Frankfurt) | ja |
| Twilio | Telefonie und SMS | Region IE1 (Irland) | ja |
| Resend (optional) | E-Mails (Einladungen, Passwort-Reset) | EU-Region wählen / SCC | ja |
| Stripe (optional) | Abrechnung | EU-Niederlassung / SCC | ja |
| OpenAI (optional) | KI-Vorschläge, nur Text ohne Rufnummern und Namen | Siehe `docs/ARCHITEKTUR.md` Abschnitt 9 | ja |

Vor Aktivierung eines Dienstes sind die passenden Verträge und die Region in den Konten zu setzen.
Fehlt ein Schlüssel, bleibt die Funktion deaktiviert; es werden keine Daten an den Dienst gesendet.

## 4. Speicherdauer und Löschung

| Daten | Aufbewahrung |
|---|---|
| Organisation nach Löschantrag | sofort gesperrt (kein Login, keine Sitzungen, Nummern inaktiv), 30 Tage Wiederherstellung, danach endgültig gelöscht |
| Endgültige Löschung | `npm run db:purge -- --days 30` entfernt Organisationen und alle zugehörigen Daten (Leads, Anrufe, Nachrichten, Notizen, Nutzer) per Datenbank-Kaskade |
| Einladungen | Ablauf nach 14 Tagen (Organisation) bzw. 7 Tagen (Team); Bereinigung nach 30 Tagen |
| Passwort-Reset-Links | 1 Stunde gültig; Bereinigung nach 30 Tagen |
| Login-Sperrzähler | Bereinigung nach 30 Tagen |
| Webhook-Ereignisse | Bereinigung nach 30 Tagen |
| Nachrichten und Leads | bis zur Löschung durch den Kundenbetrieb |

Der stündliche/tägliche Cron-Lauf (`POST /api/v1/internal/cron`) bereinigt abgelaufene Auth-Daten;
`db:purge` läuft separat in beliebigem Rhythmus (z. B. täglich per Scheduler oder von Hand).

## 5. Betroffenenrechte und Selbstbedienung

- **Auskunft/Export:** Inhaber exportiert unter *Einstellungen → Daten & Datenschutz* oder per
  `GET /api/v1/settings/export` alle Daten der Organisation als JSON (ohne Passwort-Hashes und Tokens).
- **Löschung:** Inhaber bestätigt unter *Einstellungen → Daten & Datenschutz* oder per
  `DELETE /api/v1/settings/organization` mit Organisationsname und Passwort. Danach endet jeder Zugang.
- **Berichtigung:** Leads, Nutzer, Einstellungen sind in der App änderbar.
- **Widerspruch gegen SMS:** STOP an die Geschäftsnummer sperrt die Rufnummer sofort.
- **Anfragen von Anrufern:** Der Kundenbetrieb beantwortet Anfragen seiner Anrufer; der Betreiber
  unterstützt bei technischen Maßnahmen. Meldewege sind im AVV zu regeln.

## 6. Technische und organisatorische Maßnahmen (TOMM)

- **Verschlüsselung:** HTTPS überall (HSTS), verschlüsselte Verbindungen zu Datenbank und Diensten.
- **Mandantentrennung:** Jede Abfrage filtert über `organizationId` aus dem Zugriffstoken; fremde IDs liefern 404.
- **Zugriffsschutz:** Rollen (`owner`, `admin`, `employee`), starke Passwort-Hashes (bcrypt), kurze
  Zugriffstoken (15 Minuten), rotierende Refresh-Token, Sitzungsverwaltung, Sperren gegen Passwortraten.
- **Demo-Schutz:** Demo-Daten sind in Produktion schreibgeschützt; offene Registrierung ist zu, Zugang nur per Einladung.
- **Webhooks:** Twilio-Signatur und Stripe-Signatur werden geprüft; ohne gültige Signatur 403.
- **Geheimnisse:** nur in Umgebungsvariablen, nie im Repository oder im Browser.
- **Protokolle ohne Inhalte:** Request-Logs enthalten keine IP, keine Query, keinen Body, keine Token
  (Einladungstoken im Pfad werden geschwärzt). Anwendungsfehler loggen nur Fehlername und Meldung.
- **Löschkonzept:** siehe Abschnitt 4; Abläufe und Nachweise sind zu dokumentieren (Verzeichnis der Verarbeitungstätigkeiten).
- **Datensparsamkeit:** KI erhält keine Rufnummern oder Namen; keine Aufnahmen; Vorlagen kurz halten.
- **Vor dem Livegang offen:** AVV-Verträge, Verzeichnis der Verarbeitungstätigkeiten, Regionen der Dienste
  prüfen, Datenschutzerklärung und Impressum der Website ergänzen, § 7 UWG für Rückruf-SMS prüfen,
  Vorfallmeldeprozess (72 Stunden) festlegen, regelmäßige Sicherung der Neon-Datenbank (Point-in-Time-Recovery) dokumentieren.
