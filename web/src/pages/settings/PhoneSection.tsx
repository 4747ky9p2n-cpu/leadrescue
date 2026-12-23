import { useEffect, useState } from "react";
import { Info, Phone } from "lucide-react";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import type { PhoneConnectionStatus, PhoneNumberInfo } from "../../lib/types";
import { EmptyState, ErrorBlock, LoadingBlock } from "../../components/ui";

const STATUS_STYLES: Record<PhoneConnectionStatus, string> = {
  demo: "bg-warning/10 text-warning",
  pending: "bg-brand-50 text-brand-600",
  connected: "bg-success/10 text-success",
  error: "bg-danger/10 text-danger",
};

export function PhoneSection() {
  const { t } = useI18n();
  const [numbers, setNumbers] = useState<PhoneNumberInfo[]>([]);
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<{ numbers: PhoneNumberInfo[]; providerConfigured: boolean }>("/settings/phones")
      .then((res) => {
        if (cancelled) return;
        setNumbers(res.data.numbers);
        setProviderConfigured(res.data.providerConfigured);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : t("common.errorTitle"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, t]);

  if (loading && numbers.length === 0) return <LoadingBlock />;
  if (error && numbers.length === 0) return <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />;

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">{t("settings.phone.title")}</h2>
            <p className="mt-0.5 text-xs text-muted">{t("settings.phone.subtitle")}</p>
          </div>
          <span className={`chip ${providerConfigured ? "bg-success/10 text-success" : "bg-bg text-muted"}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${providerConfigured ? "bg-success" : "bg-muted"}`} />
            {providerConfigured ? t("settings.phone.providerOn") : t("settings.phone.providerOff")}
          </span>
        </div>

        {numbers.length === 0 ? (
          <EmptyState title={t("settings.phone.empty")} />
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs uppercase tracking-wide text-muted">
                  <th className="py-2.5 pr-4 font-medium">{t("settings.phone.number")}</th>
                  <th className="px-4 py-2.5 font-medium">{t("settings.phone.label")}</th>
                  <th className="px-4 py-2.5 font-medium">{t("settings.phone.provider")}</th>
                  <th className="px-4 py-2.5 font-medium">{t("settings.phone.status")}</th>
                  <th className="py-2.5 pl-4 font-medium">{t("settings.phone.active")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {numbers.map((item) => (
                  <tr key={item.id}>
                    <td className="py-3.5 pr-4">
                      <span className="inline-flex items-center gap-2 font-mono text-xs text-ink">
                        <Phone className="h-3.5 w-3.5 text-muted" aria-hidden />
                        {item.number}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-ink">{item.label ?? "–"}</td>
                    <td className="px-4 py-3.5 capitalize text-muted">{item.provider}</td>
                    <td className="px-4 py-3.5">
                      <span className={`chip ${STATUS_STYLES[item.connectionStatus]}`}>{t(`settings.conn.${item.connectionStatus}`)}</span>
                    </td>
                    <td className="py-3.5 pl-4 text-muted">{item.active ? t("common.yes") : t("common.no")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="flex items-start gap-2 rounded-xl border border-line bg-white px-4 py-3 text-xs leading-relaxed text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {t("settings.phone.note")}
      </p>
    </div>
  );
}
