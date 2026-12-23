import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";

/** Footer links to the public legal pages. */
export function LegalLinks({ className = "" }: { className?: string }) {
  const { t } = useI18n();
  return (
    <nav className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted ${className}`} aria-label="Rechtliches">
      <Link to="/impressum" className="hover:text-ink hover:underline">{t("legal.impressum")}</Link>
      <span aria-hidden>·</span>
      <Link to="/datenschutz" className="hover:text-ink hover:underline">{t("legal.datenschutz")}</Link>
      <span aria-hidden>·</span>
      <Link to="/agb" className="hover:text-ink hover:underline">{t("legal.agb")}</Link>
    </nav>
  );
}
