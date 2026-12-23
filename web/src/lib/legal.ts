/**
 * Company details for the legal pages (Impressum, Datenschutz, AGB).
 * Fill in the real data before the public launch. Until then the pages show a
 * visible placeholder notice. Do not invent register numbers or VAT IDs.
 */
export const LEGAL = {
  providerName: "[Firmenname oder Inhaber ergänzen]",
  legalForm: "[Rechtsform ergänzen, z. B. GmbH oder Einzelunternehmen]",
  representative: "[Vertretungsberechtigte Person ergänzen]",
  street: "[Straße und Hausnummer ergänzen]",
  city: "[PLZ und Ort ergänzen]",
  country: "Deutschland",
  email: "[E-Mail-Adresse ergänzen]",
  phone: "[Telefonnummer ergänzen]",
  registerCourt: "[Registergericht ergänzen, falls vorhanden]",
  registerNumber: "[Registernummer ergänzen, falls vorhanden]",
  vatId: "[USt-IdNr. ergänzen, falls vorhanden]",
  supervisoryAuthority: "[Zuständige Aufsichtsbehörde für Datenschutz ergänzen]",
  updated: "23. Dezember 2026",
};

export function legalHasPlaceholders(): boolean {
  return Object.values(LEGAL).some((value) => value.includes("[") && value.includes("ergänzen"));
}
