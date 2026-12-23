# Rechtliches vor dem Livegang (Checkliste)

> **Wichtig:** Die Seiten `/impressum`, `/datenschutz` und `/agb` in der Web-App sind Mustertexte, die auf den
> aktuellen Funktionsumfang abgestimmt sind. Sie ersetzen **keine Rechtsberatung**. Vor dem ersten zahlenden Kunden
> sollten sie von einem Anwalt oder einer Anwältin geprüft werden. Eine Garantie auf „100 % rechtssicher“ kann
> niemand geben.

## 1. Betreiberangaben eintragen (Pflicht)

Datei: `web/src/lib/legal.ts` – solange dort Platzhalter `[…]` stehen, zeigen die Rechtsseiten einen Hinweis.

- Firmenname bzw. Inhaber, Rechtsform, vertretungsberechtigte Person
- Straße, PLZ, Ort, Land
- E-Mail und Telefon (Impressum verlangt schnelle elektronische Kontaktaufnahme)
- Registergericht und Registernummer (nur falls vorhanden)
- USt-IdNr. (nur falls vorhanden)
- Zuständige Datenschutz-Aufsichtsbehörde

Nach dem Ausfüllen neu bauen/deployen (Vercel deployt automatisch nach Push).

## 2. Verträge mit Dienstleistern (AVV nach Art. 28 DSGVO)

Mit jedem aktiven Dienstleister einen Auftragsverarbeitungsvertrag abschließen bzw. die Online-Zustimmung im Konto
aktivieren und archivieren:

- Vercel (Hosting) und Neon (Datenbank) – Region prüfen (EU bevorzugt)
- Stripe (Zahlungen) – AV-Vertrag im Stripe-Dashboard
- Resend (E-Mail) – AV-Vertrag im Resend-Dashboard
- Google (Gmail-Anbindung, nur wenn genutzt)
- OpenAI (KI, nur wenn `OPENAI_API_KEY` gesetzt ist)
- Twilio (Telefonie/SMS, nur wenn eine Nummer verbunden wird)

Mit jedem Kundenbetrieb: AVV nach Art. 28 DSGVO abschließen. Vorlage zum Ausfüllen: [AVV.md](AVV.md) (Platzhalter
eintragen, anwaltlich prüfen lassen; Datenbankregion `us-east-1` beachten bzw. auf EU-Region umziehen, Anleitung:
[NEON-UMZUG.md](NEON-UMZUG.md)).

## 3. Weitere Pflichten

- **Verzeichnis der Verarbeitungstätigkeiten** (Art. 30 DSGVO) führen – Vorlage: `docs/DSGVO.md`.
- **Datenschutz-Folgenabschätzung** prüfen (in der Regel erst bei umfangreicher Überwachung nötig).
- **§ 7 UWG für SMS:** Rückruf-SMS nur bei geschäftlichem Anrufkontext bzw. wirksamer Einwilligung; STOP sofort beachten.
- **Preise:** Klären, ob 29/59/99 € netto oder brutto sind, und USt.-Hinweis in Checkout/AGB angleichen.
- **Widerrufsrecht:** AGB gelten nur für Unternehmer (§ 14 BGB). Sollen Verbraucher buchen können, ist eine
  Widerrufsbelehrung mit Muster-Widerrufsformular nötig.
- **Trial-Erinnerung:** geht 30 Minuten vor Ende der Testphase an den Inhaber (nur wenn Resend aktiv ist und die
  Testphase innerhalb der letzten 30 Minuten endet).
- **Löschkonzept / Backups:** `npm run db:purge -- --days 30` regelmäßig ausführen; Point-in-Time-Recovery bei Neon
  dokumentieren; Vorfallmeldeprozess (72 Stunden) festlegen.
- **Barrierefreiheit / BFSG:** Für B2B-SaaS derzeit regelmäßig nicht anwendbar; bei Verbraucherangebot prüfen.

## 4. Gepflegte Seiten in der App

| Pfad | Inhalt | Grundlage |
|---|---|---|
| `/impressum` | Anbieterkennzeichnung, Kontakt, Haftung, Urheberrecht | § 5 DDG, § 18 MStV |
| `/datenschutz` | Verarbeitungen, Rechtsgrundlagen, Empfänger, Cookies, Rechte | Art. 13/14 DSGVO, § 25 TDDDG |
| `/agb` | Geltungsbereich (B2B), Testphase, Preise, Kündigung, Haftung | §§ 305 ff. BGB |

Links zu den Seiten stehen auf der Login-Seite, auf Einladungs-/Passwortseiten, in der Seitenleiste der App und auf
den Rechtsseiten selbst.
