import { Link } from "react-router-dom";
import { ArrowRight, Construction } from "lucide-react";
import { useI18n } from "../lib/i18n";

export function PlaceholderPage({ titleKey }: { titleKey: string }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-xl">
      <div className="card flex flex-col items-center px-8 py-14 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-500">
          <Construction className="h-5 w-5" aria-hidden />
        </span>
        <h1 className="mt-4 text-xl font-semibold text-ink">{t(titleKey)}</h1>
        <p className="mt-1 text-sm font-medium text-brand-600">{t("layout.placeholder.title")}</p>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">{t("layout.placeholder.text")}</p>
        <Link to="/" className="btn-primary mt-6">
          {t("layout.placeholder.cta")}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
