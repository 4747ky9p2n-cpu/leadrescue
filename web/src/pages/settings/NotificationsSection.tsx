import { useEffect, useState } from "react";
import { Check, Info, Save } from "lucide-react";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import type { NotificationPrefs } from "../../lib/types";
import { ErrorBlock, LoadingBlock, Spinner } from "../../components/ui";

const ITEMS: { key: keyof NotificationPrefs; labelKey: string; hintKey: string }[] = [
  { key: "newLeadAlerts", labelKey: "settings.notifications.newLead", hintKey: "settings.notifications.newLeadHint" },
  { key: "incomingMessageAlerts", labelKey: "settings.notifications.incoming", hintKey: "settings.notifications.incomingHint" },
  { key: "failedDeliveryAlerts", labelKey: "settings.notifications.failed", hintKey: "settings.notifications.failedHint" },
  { key: "callbackReminders", labelKey: "settings.notifications.callback", hintKey: "settings.notifications.callbackHint" },
];

export function NotificationsSection({ canManage }: { canManage: boolean }) {
  const { t } = useI18n();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<NotificationPrefs>("/settings/notifications")
      .then((res) => {
        if (cancelled) return;
        setPrefs(res.data);
        setDirty(false);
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

  const toggle = (key: keyof NotificationPrefs) => {
    if (!prefs || !canManage) return;
    setPrefs({ ...prefs, [key]: !prefs[key] });
    setDirty(true);
    setSaved(false);
  };

  const save = async () => {
    if (!prefs || saving || !dirty) return;
    setSaving(true);
    setFormError(null);
    setSaved(false);
    try {
      const res = await api<NotificationPrefs>("/settings/notifications", { method: "PATCH", body: prefs });
      setPrefs(res.data);
      setDirty(false);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2400);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("settings.notifications.error"));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !prefs) return <LoadingBlock />;
  if (error && !prefs) return <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />;
  if (!prefs) return null;

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">{t("settings.notifications.title")}</h2>
            <p className="mt-0.5 text-xs text-muted">{t("settings.notifications.subtitle")}</p>
          </div>
          {saved ? (
            <span className="chip bg-success/10 text-success" role="status">
              <Check className="h-3.5 w-3.5" aria-hidden />
              {t("settings.notifications.saved")}
            </span>
          ) : null}
        </div>

        <ul className="mt-4 divide-y divide-line">
          {ITEMS.map((item) => {
            const enabled = prefs[item.key];
            return (
              <li key={item.key} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{t(item.labelKey)}</p>
                  <p className="mt-0.5 text-xs text-muted">{t(item.hintKey)}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={t(item.labelKey)}
                  disabled={!canManage || saving}
                  onClick={() => toggle(item.key)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    enabled ? "bg-brand-500" : "bg-line"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-all ${enabled ? "left-[22px]" : "left-0.5"}`}
                  />
                </button>
              </li>
            );
          })}
        </ul>

        {formError ? (
          <p className="mt-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
            {formError}
          </p>
        ) : null}

        {canManage ? (
          <div className="mt-4 flex justify-end border-t border-line pt-4">
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={!dirty || saving}>
              {saving ? <Spinner /> : <Save className="h-4 w-4" aria-hidden />}
              {saving ? t("common.saving") : t("common.save")}
            </button>
          </div>
        ) : null}
      </div>

      <p className="flex items-start gap-2 rounded-xl border border-line bg-white px-4 py-3 text-xs leading-relaxed text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {t("settings.notifications.note")}
      </p>
    </div>
  );
}
