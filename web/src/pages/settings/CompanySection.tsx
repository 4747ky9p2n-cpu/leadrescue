import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Save } from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import type { CompanySettings } from "../../lib/types";
import { ErrorBlock, LoadingBlock, Spinner } from "../../components/ui";

const TIMEZONES = [
  "Europe/Berlin",
  "Europe/Vienna",
  "Europe/Zurich",
  "Europe/London",
  "Europe/Amsterdam",
  "Europe/Paris",
  "Europe/Madrid",
  "Europe/Warsaw",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
];

export function CompanySection({ canManage }: { canManage: boolean }) {
  const { refreshMe } = useAuth();
  const { t } = useI18n();

  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [timezone, setTimezone] = useState("Europe/Berlin");
  const [locale, setLocale] = useState<"de" | "en">("de");
  const [forwarding, setForwarding] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const apply = useCallback((data: CompanySettings) => {
    setSettings(data);
    setName(data.name);
    setEmail(data.email);
    setTimezone(data.timezone);
    setLocale(data.locale);
    setForwarding(data.forwardingNumber ?? "");
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<CompanySettings>("/settings/company")
      .then((res) => {
        if (!cancelled) apply(res.data);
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
  }, [apply, reloadKey, t]);

  const dirty =
    settings !== null &&
    (name.trim() !== settings.name ||
      email.trim() !== settings.email ||
      timezone !== settings.timezone ||
      locale !== settings.locale ||
      forwarding.trim() !== (settings.forwardingNumber ?? ""));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!settings || saving || !dirty) return;
    setSaving(true);
    setFormError(null);
    setSaved(false);
    try {
      const res = await api<CompanySettings>("/settings/company", {
        method: "PATCH",
        body: { name: name.trim(), email: email.trim(), timezone, locale, forwardingNumber: forwarding.trim() || null },
      });
      apply(res.data);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2400);
      await refreshMe();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("settings.company.error"));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !settings) return <LoadingBlock />;
  if (error && !settings) return <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />;
  if (!settings) return null;

  const timezoneOptions = TIMEZONES.includes(settings.timezone) ? TIMEZONES : [settings.timezone, ...TIMEZONES];

  return (
    <form onSubmit={save} className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">{t("settings.tab.company")}</h2>
          <p className="mt-0.5 text-xs text-muted">{t("settings.company.subtitle")}</p>
        </div>
        {saved ? (
          <span className="chip bg-success/10 text-success" role="status">
            <Check className="h-3.5 w-3.5" aria-hidden />
            {t("settings.company.saved")}
          </span>
        ) : null}
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="company-name">
            {t("settings.company.name")}
          </label>
          <input id="company-name" className="input" value={name} disabled={!canManage || saving} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="company-email">
            {t("settings.company.email")}
          </label>
          <input id="company-email" type="email" className="input" value={email} disabled={!canManage || saving} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="company-timezone">
            {t("settings.company.timezone")}
          </label>
          <select id="company-timezone" className="input" value={timezone} disabled={!canManage || saving} onChange={(e) => setTimezone(e.target.value)}>
            {timezoneOptions.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-muted">{t("settings.company.timezoneHint")}</p>
        </div>
        <div>
          <label className="label" htmlFor="company-locale">
            {t("settings.company.language")}
          </label>
          <select id="company-locale" className="input" value={locale} disabled={!canManage || saving} onChange={(e) => setLocale(e.target.value as "de" | "en")}>
            <option value="de">{t("layout.language.de")}</option>
            <option value="en">{t("layout.language.en")}</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="company-forwarding">
            {t("settings.company.forwarding")}
          </label>
          <input
            id="company-forwarding"
            type="tel"
            className="input"
            placeholder="+491701234567"
            value={forwarding}
            disabled={!canManage || saving}
            maxLength={32}
            onChange={(e) => setForwarding(e.target.value)}
          />
          <p className="mt-1.5 text-xs text-muted">{t("settings.company.forwardingHint")}</p>
        </div>
        <div>
          <p className="label">{t("settings.company.country")}</p>
          <p className="flex h-10 items-center text-sm text-ink">{settings.country}</p>
        </div>
        <div>
          <p className="label">{t("settings.company.plan")}</p>
          <p className="flex h-10 items-center text-sm text-ink">
            {t(`layout.plan.${settings.plan}`)} · {settings.mode === "demo" ? t("common.demoShort") : "Live"}
          </p>
        </div>
      </div>

      {formError ? (
        <p className="mt-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
          {formError}
        </p>
      ) : null}

      {canManage ? (
        <div className="mt-5 flex justify-end border-t border-line pt-4">
          <button type="submit" className="btn-primary" disabled={!dirty || saving || !name.trim() || !email.trim()}>
            {saving ? <Spinner /> : <Save className="h-4 w-4" aria-hidden />}
            {saving ? t("common.saving") : t("common.save")}
          </button>
        </div>
      ) : null}
    </form>
  );
}
