import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { LEGAL, legalHasPlaceholders } from "../lib/legal";
import { LegalLinks } from "../components/LegalLinks";

function H2({ children }: { children: ReactNode }) {
  return <h2 className="mt-7 text-lg font-semibold text-ink">{children}</h2>;
}

function P({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-sm leading-relaxed text-ink">{children}</p>;
}

function UL({ children }: { children: ReactNode }) {
  return <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink">{children}</ul>;
}

function LegalShell({ title, children }: { title: string; children: ReactNode }) {
  const placeholders = legalHasPlaceholders();
  return (
    <div className="min-h-screen bg-bg">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
          <Link to="/login" className="inline-flex items-center gap-2 text-sm font-medium text-ink hover:text-brand-600">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Zurück zur Anmeldung
          </Link>
          <span className="text-sm font-semibold tracking-tight text-ink">
            Missed<span className="text-brand-500">Lead</span>
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        <p className="mt-1 text-xs text-muted">Stand: {LEGAL.updated} · Rechtlich verbindlich ist die deutsche Fassung.</p>

        {placeholders ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs leading-relaxed text-warning" role="note">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              Hinweis: Die Betreiberangaben (Name, Anschrift, Kontakt, ggf. Register und USt-IdNr.) sind noch Platzhalter. Sie werden in
              <code className="mx-1 rounded bg-white/60 px-1">web/src/lib/legal.ts</code>
              eingetragen. Erst danach ist diese Seite vollständig.
            </span>
          </div>
        ) : null}

        <div className="mt-4">{children}</div>

        <footer className="mt-10 border-t border-line pt-5">
          <LegalLinks />
          <p className="mt-2 text-center text-xs text-muted">© {new Date().getFullYear()} {LEGAL.providerName}</p>
        </footer>
      </main>
    </div>
  );
}

/* -------------------------------- Impressum ------------------------------- */

export function ImpressumPage() {
  return (
    <LegalShell title="Impressum">
      <H2>Angaben gemäß § 5 DDG</H2>
      <P>
        {LEGAL.providerName}
        <br />
        {LEGAL.legalForm}
        <br />
        {LEGAL.street}
        <br />
        {LEGAL.city}
        <br />
        {LEGAL.country}
      </P>

      <H2>Vertreten durch</H2>
      <P>{LEGAL.representative}</P>

      <H2>Kontakt</H2>
      <P>
        E-Mail: {LEGAL.email}
        <br />
        Telefon: {LEGAL.phone}
      </P>

      <H2>Registereintrag und Umsatzsteuer</H2>
      <P>
        Registergericht: {LEGAL.registerCourt}
        <br />
        Registernummer: {LEGAL.registerNumber}
        <br />
        Umsatzsteuer-Identifikationsnummer gemäß § 27a UStG: {LEGAL.vatId}
      </P>

      <H2>Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</H2>
      <P>
        {LEGAL.representative}
        <br />
        {LEGAL.street}, {LEGAL.city}
      </P>

      <H2>Verbraucherstreitbeilegung</H2>
      <P>
        Wir sind nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen. Unser
        Angebot richtet sich an Unternehmerinnen und Unternehmer im Sinne des § 14 BGB.
      </P>

      <H2>Haftung für Inhalte</H2>
      <P>
        Als Diensteanbieter sind wir für eigene Inhalte auf diesen Seiten nach den allgemeinen Gesetzen verantwortlich. Wir sind jedoch nicht
        verpflichtet, übermittelte oder gespeicherte fremde Informationen zu überwachen oder nach Umständen zu forschen, die auf eine
        rechtswidrige Tätigkeit hinweisen. Verpflichtungen zur Entfernung oder Sperrung der Nutzung von Informationen nach den allgemeinen
        Gesetzen bleiben hiervon unberührt. Eine diesbezügliche Haftung ist erst ab dem Zeitpunkt der Kenntnis einer konkreten Rechtsverletzung
        möglich.
      </P>

      <H2>Haftung für Links</H2>
      <P>
        Unser Angebot enthält Links zu externen Websites Dritter, auf deren Inhalte wir keinen Einfluss haben. Für die Inhalte der verlinkten
        Seiten ist stets der jeweilige Anbieter oder Betreiber verantwortlich. Eine permanente inhaltliche Kontrolle der verlinkten Seiten ist
        ohne konkrete Anhaltspunkte einer Rechtsverletzung nicht zumutbar. Bei Bekanntwerden von Rechtsverletzungen entfernen wir solche Links
        unverzüglich.
      </P>

      <H2>Urheberrecht</H2>
      <P>
        Die durch uns erstellten Inhalte und Werke auf diesen Seiten unterliegen dem deutschen Urheberrecht. Die Vervielfältigung, Bearbeitung,
        Verbreitung und jede Art der Verwertung außerhalb der Grenzen des Urheberrechts bedürfen unserer schriftlichen Zustimmung. Soweit die
        Inhalte auf dieser Seite nicht von uns erstellt wurden, werden die Urheberrechte Dritter beachtet.
      </P>
    </LegalShell>
  );
}

/* ------------------------------- Datenschutz ------------------------------ */

export function DatenschutzPage() {
  return (
    <LegalShell title="Datenschutzerklärung">
      <P>
        Der Schutz Ihrer personenbezogenen Daten ist uns wichtig. Diese Erklärung informiert Sie darüber, welche Daten wir beim Besuch unserer
        Website und bei der Nutzung von MissedLead verarbeiten, zu welchem Zweck und auf welcher Rechtsgrundlage.
      </P>

      <H2>1. Verantwortlicher</H2>
      <P>
        {LEGAL.providerName}, {LEGAL.street}, {LEGAL.city}, {LEGAL.country}
        <br />
        E-Mail: {LEGAL.email} · Telefon: {LEGAL.phone}
      </P>

      <H2>2. Hosting und Server-Logdateien</H2>
      <P>
        Unsere Web-App und die Programmierschnittstelle (API) werden bei Vercel Inc. (USA) betrieben, die Datenbank bei Neon (PostgreSQL,
        gehostet in der von uns gewählten Region). Beim Aufruf werden technisch notwendige Verbindungsdaten verarbeitet (z. B. IP-Adresse,
        Zeitpunkt, aufgerufene Adresse, Browserkennung, Statuscode). Unsere Anwendungsprotokolle enthalten nur Methode, Pfad, Status und Dauer,
        keine Inhalte und keine Zugangsdaten. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO (sicherer, stabiler Betrieb); mit den Anbietern
        bestehen Verträge zur Auftragsverarbeitung nach Art. 28 DSGVO.
      </P>

      <H2>3. Konto, Vertrag und Nutzung</H2>
      <P>
        Für die Nutzung von MissedLead verarbeiten wir die Daten Ihres Betriebs (Firmenname, E-Mail-Adresse, Zeitzone, Spracheinstellung), die
        Daten der Benutzerkonten (Name, E-Mail-Adresse, Rolle, verschlüsseltes Passwort) sowie die im Betrieb angelegten Inhalte (Leads, Anrufe,
        Nachrichten, Notizen, Automatisierungen, Kundenanfragen). Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO (Vertragserfüllung) sowie
        Art. 6 Abs. 1 lit. f DSGVO für Sicherheit und Missbrauchsabwehr (z. B. Sperren gegen Passwortraten). Die Demo-Daten sind Beispieldaten und
        in der Live-Umgebung schreibgeschützt.
      </P>
      <P>
        Für die Daten, die Ihr Betrieb über Kundinnen und Kunden sowie Mitarbeitende in MissedLead speichert, ist Ihr Betrieb der Verantwortliche;
        wir handeln als Auftragsverarbeiter und schließen auf Wunsch den Vertrag zur Auftragsverarbeitung nach Art. 28 DSGVO ab.
      </P>

      <H2>4. Zahlungsabwicklung (Stripe)</H2>
      <P>
        Für kostenpflichtige Tarife nutzen wir Stripe Payments Europe Limited (Irland). Beim Checkout geben Sie Zahlungsdaten direkt bei Stripe
        ein; wir erhalten keine vollständigen Kartendaten, sondern nur Kundenkennung, Tarif, Abo-Status und Zahlungszeitraum. Rechtsgrundlage
        ist Art. 6 Abs. 1 lit. b DSGVO; Aufbewahrung von Rechnungsdaten nach Art. 6 Abs. 1 lit. c DSGVO i. V. m. § 147 AO / § 257 HGB.
      </P>

      <H2>5. E-Mail-Versand (Resend)</H2>
      <P>
        Transaktionale E-Mails (Einladungen, Passwort-Reset, Erinnerung vor Ende der Testphase) versenden wir über Resend. Dabei werden
        Empfängeradresse, Name (soweit angegeben) und Nachrichteninhalt an Resend übermittelt und protokolliert. Rechtsgrundlage ist
        Art. 6 Abs. 1 lit. b und lit. f DSGVO (Vertragserfüllung und Erinnerung an den Vertragsabschluss). Der Versand erfolgt derzeit nur an
        bestätigte Empfänger; eine eigene Versanddomain ist vorgesehen.
      </P>

      <H2>6. Google-Konto und Gmail (freiwillige Anbindung)</H2>
      <P>
        Inhaber und Admins können ein Google-Konto verbinden, um E-Mails aus Gmail auszuwerten. Dabei wird ausschließlich lesend auf E-Mails der
        letzten sieben Tage im Posteingang zugegriffen (Berechtigung <code>gmail.readonly</code>). Die Verbindung ist freiwillig; Rechtsgrundlage
        ist Art. 6 Abs. 1 lit. b und lit. f DSGVO (Bearbeitung von Kundenanfragen). Google erhält beim Verbinden die Zustimmung über seine
        eigene Einwilligungsseite.
      </P>
      <UL>
        <li>Gespeichert werden die Absenderadresse, der Name (falls übermittelt), Betreff, Inhalt, Eingangszeitpunkt sowie die Zusammenfassung.</li>
        <li>Das Google-Refresh-Token wird verschlüsselt (AES-256-GCM) in unserer Datenbank gespeichert und nie im Klartext ausgegeben.</li>
        <li>Die Berechtigung lässt sich jederzeit über „Trennen“ in der App oder in den Google-Kontoeinstellungen widerrufen; wir löschen dann die gespeicherten Tokens.</li>
        <li>E-Mails werden nicht zu Werbezwecken verwendet und nicht an Dritte außer den unten genannten Dienstleistern weitergegeben.</li>
      </UL>

      <H2>7. KI-gestützte Zusammenfassungen (OpenAI, optional)</H2>
      <P>
        Wenn die KI-Funktion aktiviert ist, werden Inhalte von E-Mails bzw. Nachrichten zur Erstellung von Zusammenfassungen, Kategorien,
        Prioritäten und Antwortvorschlägen an OpenAI übermittelt. E-Mail-Adressen, Rufnummern und Namen werden vor der Übermittlung automatisch
        entfernt. Es werden keine Entscheidungen mit rechtlicher Wirkung allein durch KI getroffen; Vorschläge sind als ungeprüft gekennzeichnet.
        Rechtsgrundlage ist Art. 6 Abs. 1 lit. b und lit. f DSGVO. Ist kein Schlüssel hinterlegt, werden keine Daten an OpenAI gesendet.
      </P>

      <H2>8. Telefonie und SMS (Twilio, optional)</H2>
      <P>
        Für Anrufweiterleitung, verpasste Anrufe und SMS nutzen wir Twilio (Twilio Ireland Limited). Verarbeitet werden Rufnummern, Anrufstatus,
        Anrufzeit und -dauer, Nachrichteninhalte und Zustellstatus. Es werden keine Gespräche aufgezeichnet. Eingehende SMS werden ausgewertet;
        das Stichwort STOP (oder ABMELDEN) sperrt die Rufnummer sofort für weitere SMS. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b und lit. f DSGVO.
      </P>

      <H2>9. Empfänger und Drittlandübermittlung</H2>
      <P>Wir setzen folgende Auftragsverarbeiter und Empfänger ein, jeweils nur soweit die Funktion aktiviert ist:</P>
      <UL>
        <li>Vercel Inc. (Hosting, USA) und Neon Inc. (Datenbank, Region nach unserer Konfiguration)</li>
        <li>Stripe Payments Europe Limited (Zahlungsabwicklung, Irland)</li>
        <li>Resend (E-Mail-Versand, USA)</li>
        <li>Google Ireland Limited / Google LLC (Gmail-Anbindung, USA)</li>
        <li>OpenAI (KI-Funktionen, USA)</li>
        <li>Twilio Ireland Limited (Telefonie und SMS, Irland)</li>
      </UL>
      <P>
        Bei einer Übermittlung in die USA stützen wir uns auf das EU-US Data Privacy Framework, soweit der Anbieter zertifiziert ist, andernfalls
        auf die Standardvertragsklauseln der EU-Kommission und ergänzende Schutzmaßnahmen. Kopien der Garantien stellen wir auf Anfrage bereit.
      </P>

      <H2>10. Cookies und lokale Speicherung</H2>
      <P>
        Wir setzen keine Werbe- oder Tracking-Cookies ein. In der App werden technisch notwendige Daten im lokalen Speicher des Browsers abgelegt
        (Anmelde-Token, gewählte Sprache, Seitenleisten-Zustand). Hierfür ist nach § 25 Abs. 2 TDDDG keine Einwilligung erforderlich.
      </P>

      <H2>11. Speicherdauer und Löschung</H2>
      <UL>
        <li>Organisationen werden nach einem Löschantrag sofort gesperrt, nach 30 Tagen Wiederherstellungsfrist endgültig mit allen zugehörigen Daten gelöscht (Leads, Anrufe, Nachrichten, Benutzer, Anfragen, Integrationen).</li>
        <li>Einladungen laufen nach 7 bzw. 14 Tagen ab; Passwort-Reset-Links nach 1 Stunde. Abgelaufene Daten werden spätestens nach 30 Tagen bereinigt.</li>
        <li>Login-Sperrzähler und Webhook-Ereignisse werden spätestens nach 30 Tagen gelöscht.</li>
        <li>Rechnungs- und Zahlungsdaten bewahren wir im Rahmen der gesetzlichen Aufbewahrungsfristen auf.</li>
      </UL>

      <H2>12. Ihre Rechte</H2>
      <P>
        Sie haben das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschen (Art. 17), Einschränkung der Verarbeitung (Art. 18),
        Datenübertragbarkeit (Art. 20) und Widerspruch gegen die Verarbeitung auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO (Art. 21). Eine
        erteilte Einwilligung können Sie jederzeit widerrufen. Zudem haben Sie das Beschwerderecht bei einer Datenschutz-Aufsichtsbehörde, für
        uns zuständig: {LEGAL.supervisoryAuthority}.
      </P>
      <P>
        Inhaber können in der App unter „Einstellungen → Daten &amp; Datenschutz“ alle Daten ihres Betriebs als JSON exportieren und den Betrieb
        mit Passwortbestätigung löschen. Für weitere Anliegen wenden Sie sich bitte an {LEGAL.email}.
      </P>

      <H2>13. Datensicherheit</H2>
      <P>
        Die Übertragung erfolgt verschlüsselt über HTTPS. Passwörter werden als starke Hashes gespeichert, Zugangs-Token sind kurzlebig, und
        jeder Zugriff ist auf die eigene Organisation begrenzt. Externe Tokens (Google) werden verschlüsselt gespeichert. Weitere Maßnahmen und
        die Löschabläufe dokumentieren wir im Verzeichnis der Verarbeitungstätigkeiten.
      </P>

      <H2>14. Keine automatisierte Entscheidungsfindung</H2>
      <P>Es findet keine ausschließlich automatisierte Entscheidung einschließlich Profiling mit rechtlicher Wirkung Ihnen gegenüber statt.</P>

      <H2>15. Änderungen dieser Erklärung</H2>
      <P>
        Wir passen diese Datenschutzerklärung an, wenn sich Funktionen oder Rechtslage ändern. Es gilt die jeweils auf dieser Seite
        veröffentlichte Fassung.
      </P>
    </LegalShell>
  );
}

/* ----------------------------------- AGB ---------------------------------- */

export function AgbPage() {
  return (
    <LegalShell title="Allgemeine Geschäftsbedingungen">
      <H2>§ 1 Geltungsbereich</H2>
      <P>
        Diese Allgemeinen Geschäftsbedingungen gelten für alle Verträge über die Nutzung der Software MissedLead (nachfolgend „Dienst“) zwischen
        {LEGAL.providerName} (nachfolgend „Anbieter“) und dem Kunden. Der Dienst richtet sich ausschließlich an Unternehmerinnen und Unternehmer,
        juristische Personen des öffentlichen Rechts und öffentlich-rechtliche Sondervermögen im Sinne des § 14 BGB. Ein Vertragsschluss mit
        Verbrauchern ist ausgeschlossen; ein Widerrufsrecht nach §§ 355 ff. BGB besteht daher nicht. Abweichende Bedingungen des Kunden werden
        nur wirksam, wenn der Anbieter ihnen ausdrücklich schriftlich zustimmt.
      </P>

      <H2>§ 2 Vertragsgegenstand</H2>
      <P>
        Der Anbieter stellt den Dienst als webbasierte Software zur Verfügung. Der Dienst unterstützt Betriebe dabei, verpasste Anrufe zu erfassen,
        Kundenanfragen per SMS zu beantworten, Leads zu verwalten und – bei eingerichteter Anbindung – E-Mails aus einem verbundenen Google-Konto
        zusammenzufassen und dem Team zuzuweisen. Der genaue Funktionsumfang ergibt sich aus der jeweils gebuchten Leistungsbeschreibung und den
        Einschränkungen des Tarifs. Der Anbieter schuldet keine bestimmten geschäftlichen Ergebnisse, insbesondere keine bestimmte Anzahl an
        Rückgewinnungen oder Umsätzen.
      </P>

      <H2>§ 3 Vertragsschluss und Zugang</H2>
      <P>
        Der Zugang erfolgt über eine Einladung des Anbieters. Mit dem Abschluss der Registrierung und der Einrichtung des Betriebs kommt der
        Vertrag zustande. Der Kunde benennt bei der Registrierung vollständige und richtige Angaben zu seinem Betrieb und ist verpflichtet,
        seine Zugangsdaten geheim zu halten und den Anbieter bei einem Missbrauchsverdacht unverzüglich zu informieren. Der Kunde ist für alle
        Handlungen verantwortlich, die über seine Zugänge vorgenommen werden.
      </P>

      <H2>§ 4 Kostenlose Testphase</H2>
      <P>
        Jeder Betrieb erhält einmalig eine kostenlose Testphase von zwei Stunden ab Einrichtung des Betriebs. Während der Testphase sind die
        Funktionen des Tarifs „Starter“ verfügbar. Endet die Testphase ohne Buchung eines kostenpflichtigen Tarifs, werden Änderungen am Konto
        gesperrt; Lesen, Abmelden und die Abrechnungsseite bleiben verfügbar. Der Anbieter kann eine erneute Testphase für denselben Betrieb oder
        dieselbe geschäftliche E-Mail-Domain ablehnen. Ein Anspruch auf eine Verlängerung der Testphase besteht nicht. Etwaige gesetzliche
        Widerrufsrechte von Verbrauchern bleiben von dieser Regelung unberührt; Verbraucher können den Dienst nach § 1 nicht nutzen.
      </P>

      <H2>§ 5 Preise und Zahlung</H2>
      <P>
        Es gelten die zum Zeitpunkt der Buchung auf der Abrechnungsseite ausgewiesenen Preise (derzeit Starter 29 €, Professional 59 €, Business
        99 € pro Monat). Die Zahlung erfolgt über den Zahlungsdienstleister Stripe im Abonnement, jeweils monatlich im Voraus. Der Kunde
        ermächtigt den Anbieter bzw. Stripe, den fälligen Betrag mit der angegebenen Zahlungsart einzuziehen. Gerät der Kunde in Zahlungsverzug,
        ist der Anbieter berechtigt, den Zugang nach vorheriger Ankündigung einzuschränken, bis die Zahlung eingeht. Preisänderungen werden
        mindestens 30 Tage vor Wirksamwerden in Textform angekündigt; der Kunde kann bis zum Wirksamwerden zum Ende der laufenden Abrechnungsperiode
        kündigen. Gesetzliche Umsatzsteuer ist in den angegebenen Preisen enthalten bzw. wird gesondert ausgewiesen, soweit anwendbar.
      </P>

      <H2>§ 6 Laufzeit und Kündigung</H2>
      <P>
        Das Abonnement läuft auf unbestimmte Zeit und verlängert sich monatlich, sofern es nicht zum Ende der laufenden Abrechnungsperiode gekündigt
        wird. Die Kündigung erfolgt über die Schaltfläche „Abrechnung verwalten“ (Stripe-Kundenportal) oder in Textform an den Anbieter. Nach
        wirksamer Kündigung endet der Zugang zum Ende der bezahlten Periode. Der Kunde kann sein Konto jederzeit in den Einstellungen löschen;
        der Anbieter sperrt es sofort und löscht es nach 30 Tagen endgültig. Das Recht zur außerordentlichen Kündigung aus wichtigem Grund bleibt
        für beide Seiten unberührt.
      </P>

      <H2>§ 7 Verfügbarkeit und Wartung</H2>
      <P>
        Der Anbieter bemüht sich um eine hohe Verfügbarkeit des Dienstes, schuldet jedoch keine ununterbrochene Verfügbarkeit. Wartungsarbeiten
        und Störungen bei eingesetzten Dritten (insbesondere Hosting-, Datenbank-, Telefonie- und Zahlungsdienstleistern) können zu vorübergehenden
        Einschränkungen führen. Der Anbieter informiert den Kunden über längere geplante Wartungen nach Möglichkeit vorab.
      </P>

      <H2>§ 8 Pflichten des Kunden und zulässige Nutzung</H2>
      <UL>
        <li>Der Kunde stellt sicher, dass er zur Verarbeitung der Daten seiner Kunden und Mitarbeiter berechtigt ist und schließt mit dem Anbieter den Vertrag zur Auftragsverarbeitung nach Art. 28 DSGVO.</li>
        <li>Der Kunde verpflichtet sich, den Dienst nicht für rechtswidrige Inhalte oder Spam zu nutzen. Automatische SMS-Antworten auf verpasste Anrufe dürfen nur im Rahmen der gesetzlichen Vorgaben (§ 7 UWG, DSGVO) eingesetzt werden.</li>
        <li>Der Kunde hat die Pflicht, das Stichwort STOP zu beachten und gesperrte Rufnummern nicht erneut zu kontaktieren.</li>
        <li>Der Kunde ist für die Richtigkeit der von ihm eingegebenen Rufnummern und Daten und für die rechtmäßige Verwendung eines verbundenen Google-Kontos verantwortlich.</li>
        <li>Die Weiterveräußerung, Vermietung oder öffentliche Zugänglichmachung des Dienstes ohne Zustimmung des Anbieters ist untersagt.</li>
      </UL>

      <H2>§ 9 Haftung</H2>
      <P>
        Der Anbieter haftet unbeschränkt bei Vorsatz und grober Fahrlässigkeit, bei Verletzung von Leben, Körper oder Gesundheit sowie nach dem
        Produkthaftungsgesetz. Bei leicht fahrlässiger Verletzung wesentlicher Vertragspflichten (Kardinalpflichten) ist die Haftung auf den
        vertragstypischen, vorhersehbaren Schaden begrenzt. Im Übrigen ist die Haftung für leichte Fahrlässigkeit ausgeschlossen. Der Anbieter
        haftet nicht für den Verlust von Daten, soweit der Schaden darauf beruht, dass der Kunde eine zumutbare Datensicherung unterlassen hat.
        Der Kunde ist für die Rechtmäßigkeit der von ihm versendeten Nachrichten und der von ihm verarbeiteten Daten selbst verantwortlich.
      </P>

      <H2>§ 10 Datenschutz</H2>
      <P>
        Die Verarbeitung personenbezogener Daten richtet sich nach der Datenschutzerklärung auf dieser Website und dem Vertrag zur
        Auftragsverarbeitung nach Art. 28 DSGVO.
      </P>

      <H2>§ 11 Höhere Gewalt</H2>
      <P>
        Ereignisse höherer Gewalt, die der Anbieter nicht zu vertreten hat (z. B. Ausfälle von Strom, Netzwerken, Hosting- oder Telekommunikationsdiensten,
        Naturkatastrophen, Streik), befreien den Anbieter für die Dauer der Störung von der Leistungspflicht.
      </P>

      <H2>§ 12 Änderungen der AGB</H2>
      <P>
        Der Anbieter kann diese AGB mit einer Ankündigungsfrist von mindestens 30 Tagen in Textform ändern, sofern die Änderung für den Kunden
        zumutbar ist und keine Hauptleistungspflicht betrifft. Widerspricht der Kunde nicht bis zum Wirksamwerden, gelten die geänderten AGB als
        angenommen. Auf das Widerspruchsrecht und die Folgen wird in der Ankündigung besonders hingewiesen.
      </P>

      <H2>§ 13 Schlussbestimmungen</H2>
      <P>
        Es gilt das Recht der Bundesrepublik Deutschland unter Ausschluss des UN-Kaufrechts. Ist der Kunde Kaufmann, juristische Person des
        öffentlichen Rechts oder öffentlich-rechtliches Sondervermögen, ist Gerichtsstand der Sitz des Anbieters. Sollten einzelne Bestimmungen
        dieser AGB unwirksam sein oder werden, bleibt die Wirksamkeit der übrigen Bestimmungen unberührt; an die Stelle der unwirksamen Bestimmung
        tritt die gesetzliche Regelung.
      </P>
    </LegalShell>
  );
}
