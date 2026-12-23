import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Check, CheckCircle2, Clock, Info, Save, XCircle, Zap } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import type { Automation, AutomationStatus, MessageTemplate } from "../lib/types";
import { ErrorBlock, LoadingBlock, Spinner } from "../components/ui";

const STATUS_STYLES: Record<AutomationStatus, string> = {
  active: "bg-success/10 text-success",
  paused: "bg-bg text-muted",
  needs_configuration: "bg-warning/10 text-warning",
  error: "bg-danger/10 text-danger",
};

function StatusIcon({ status }: { status: AutomationStatus }) {
  if (status === "active") return <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />;
  if (status === "error") return <XCircle className="h-3.5 w-3.5" aria-hidden />;
  if (status === "needs_configuration") return <AlertTriangle className="h-3.5 w-3.5" aria-hidden />;
  return <Clock className="h-3.5 w-3.5" aria-hidden />;
}

function AutomationCard({
  automation,
  templates,
  canManage,
  onUpdated,
}: {
  automation: Automation;
  templates: MessageTemplate[];
  canManage: boolean;
  onUpdated: (next: Automation) => void;
}) {
  const { t, locale } = useI18n();

  const [enabled, setEnabled] = useState(automation.enabled);
  const [templateId, setTemplateId] = useState(automation.messageTemplateId ?? "");
  const [delaySeconds, setDelaySeconds] = useState(String(automation.settings.delaySeconds));
  const [maxPerDay, setMaxPerDay] = useState(String(automation.settings.maxMessagesPerNumberPerDay));
  const [duplicatePrevention, setDuplicatePrevention] = useState(automation.settings.duplicatePrevention);
  const [respondOutside, setRespondOutside] = useState(automation.settings.respondOutsideWorkingHours);
  const [quietEnabled, setQuietEnabled] = useState(automation.settings.quietHours.enabled);
  const [quietStart, setQuietStart] = useState(automation.settings.quietHours.start);
  const [quietEnd, setQuietEnd] = useState(automation.settings.quietHours.end);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const apply = useCallback((data: Automation) => {
    setEnabled(data.enabled);
    setTemplateId(data.messageTemplateId ?? "");
    setDelaySeconds(String(data.settings.delaySeconds));
    setMaxPerDay(String(data.settings.maxMessagesPerNumberPerDay));
    setDuplicatePrevention(data.settings.duplicatePrevention);
    setRespondOutside(data.settings.respondOutsideWorkingHours);
    setQuietEnabled(data.settings.quietHours.enabled);
    setQuietStart(data.settings.quietHours.start);
    setQuietEnd(data.settings.quietHours.end);
  }, []);

  const delayNumber = Number(delaySeconds);
  const delayValid = Number.isInteger(delayNumber) && delayNumber >= 0 && delayNumber <= 300;
  const maxNumber = Number(maxPerDay);
  const maxValid = Number.isInteger(maxNumber) && maxNumber >= 1 && maxNumber <= 10;

  const dirty =
    enabled !== automation.enabled ||
    templateId !== (automation.messageTemplateId ?? "") ||
    delaySeconds !== String(automation.settings.delaySeconds) ||
    maxPerDay !== String(automation.settings.maxMessagesPerNumberPerDay) ||
    duplicatePrevention !== automation.settings.duplicatePrevention ||
    respondOutside !== automation.settings.respondOutsideWorkingHours ||
    quietEnabled !== automation.settings.quietHours.enabled ||
    quietStart !== automation.settings.quietHours.start ||
    quietEnd !== automation.settings.quietHours.end;

  const disabled = !canManage || saving;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || !dirty || !delayValid || !maxValid) return;
    setSaving(true);
    setFormError(null);
    setSaved(false);
    try {
      const res = await api<Automation>(`/automations/${automation.id}`, {
        method: "PATCH",
        body: {
          enabled,
          messageTemplateId: templateId || null,
          delaySeconds: delayNumber,
          maxMessagesPerNumberPerDay: maxNumber,
          duplicatePrevention,
          respondOutsideWorkingHours: respondOutside,
          quietHours: { enabled: quietEnabled, start: quietStart, end: quietEnd },
        },
      });
      apply(res.data);
      onUpdated(res.data);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2400);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("automations.form.error"));
    } finally {
      setSaving(false);
    }
  };

  const requirements: { key: string; met: boolean }[] = [
    { key: "automations.requirements.twilio", met: automation.requirements.twilioConfigured },
    { key: "automations.requirements.phone", met: automation.requirements.phoneConnected },
    { key: "automations.requirements.template", met: automation.requirements.templateSelected },
  ];

  const lastRun = automation.lastRunAt
    ? new Date(automation.lastRunAt).toLocaleString(locale === "de" ? "de-DE" : "en-US", { dateStyle: "medium", timeStyle: "short" })
    : null;

  return (
    <form onSubmit={save} className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
            <Zap className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-ink">{automation.name}</h2>
            <p className="mt-0.5 text-xs text-muted">{t("automations.trigger")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {saved ? (
            <span className="chip bg-success/10 text-success" role="status">
              <Check className="h-3.5 w-3.5" aria-hidden />
              {t("automations.form.saved")}
            </span>
          ) : null}
          <span className={`chip ${STATUS_STYLES[automation.status]}`}>
            <StatusIcon status={automation.status} />
            {t(`automations.status.${automation.status}`)}
          </span>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-bg/40 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t("automations.requirements.title")}</p>
          <ul className="mt-2.5 space-y-2">
            {requirements.map((item) => (
              <li key={item.key} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-2 text-ink">
                  {item.met ? (
                    <Check className="h-4 w-4 text-success" aria-hidden />
                  ) : (
                    <XCircle className="h-4 w-4 text-danger" aria-hidden />
                  )}
                  {t(item.key)}
                </span>
                <span className={`text-xs font-medium ${item.met ? "text-success" : "text-danger"}`}>
                  {item.met ? t("automations.requirements.ok") : t("automations.requirements.missing")}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">{lastRun ? t("automations.lastRun", { date: lastRun }) : t("automations.neverRun")}</p>
        </div>

        <div className="space-y-4">
          <div>
            <label className="label" htmlFor={`automation-template-${automation.id}`}>
              {t("automations.form.template")}
            </label>
            <select
              id={`automation-template-${automation.id}`}
              className="input"
              value={templateId}
              disabled={disabled}
              onChange={(e) => setTemplateId(e.target.value)}
            >
              <option value="">{t("automations.form.templateNone")}</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name} ({template.language.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`automation-delay-${automation.id}`}>
                {t("automations.form.delay")}
              </label>
              <input
                id={`automation-delay-${automation.id}`}
                type="number"
                min={0}
                max={300}
                step={1}
                className="input"
                value={delaySeconds}
                disabled={disabled}
                onChange={(e) => setDelaySeconds(e.target.value)}
              />
              {!delayValid ? <p className="mt-1.5 text-xs text-danger">{t("automations.form.invalidDelay")}</p> : null}
            </div>
            <div>
              <label className="label" htmlFor={`automation-max-${automation.id}`}>
                {t("automations.form.maxPerDay")}
              </label>
              <input
                id={`automation-max-${automation.id}`}
                type="number"
                min={1}
                max={10}
                step={1}
                className="input"
                value={maxPerDay}
                disabled={disabled}
                onChange={(e) => setMaxPerDay(e.target.value)}
              />
              {!maxValid ? <p className="mt-1.5 text-xs text-danger">{t("automations.form.invalidMax")}</p> : null}
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted">{t("automations.form.delayHint")}</p>
          <p className="-mt-2 text-xs text-muted">{t("automations.form.maxPerDayHint")}</p>

          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-line text-brand-600"
                checked={duplicatePrevention}
                disabled={disabled}
                onChange={(e) => setDuplicatePrevention(e.target.checked)}
              />
              {t("automations.form.duplicatePrevention")}
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-line text-brand-600"
                checked={respondOutside}
                disabled={disabled}
                onChange={(e) => setRespondOutside(e.target.checked)}
              />
              {t("automations.form.outsideHours")}
            </label>
          </div>

          <div className="rounded-xl border border-line p-3.5">
            <label className="flex items-center gap-2 text-sm font-medium text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-line text-brand-600"
                checked={quietEnabled}
                disabled={disabled}
                onChange={(e) => setQuietEnabled(e.target.checked)}
              />
              {t("automations.form.quietHours")}
            </label>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor={`automation-quiet-start-${automation.id}`}>
                  {t("automations.form.quietStart")}
                </label>
                <input
                  id={`automation-quiet-start-${automation.id}`}
                  type="time"
                  className="input"
                  value={quietStart}
                  disabled={disabled || !quietEnabled}
                  onChange={(e) => setQuietStart(e.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor={`automation-quiet-end-${automation.id}`}>
                  {t("automations.form.quietEnd")}
                </label>
                <input
                  id={`automation-quiet-end-${automation.id}`}
                  type="time"
                  className="input"
                  value={quietEnd}
                  disabled={disabled || !quietEnabled}
                  onChange={(e) => setQuietEnd(e.target.value)}
                />
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium text-ink">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-line text-brand-600"
              checked={enabled}
              disabled={disabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            {t("automations.form.enabled")}
          </label>
        </div>
      </div>

      {formError ? (
        <p className="mt-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
          {formError}
        </p>
      ) : null}

      {canManage ? (
        <div className="mt-5 flex justify-end border-t border-line pt-4">
          <button type="submit" className="btn-primary" disabled={!dirty || saving || !delayValid || !maxValid}>
            {saving ? <Spinner /> : <Save className="h-4 w-4" aria-hidden />}
            {saving ? t("common.saving") : t("common.save")}
          </button>
        </div>
      ) : (
        <p className="mt-5 border-t border-line pt-4 text-xs text-muted">{t("automations.readOnly")}</p>
      )}
    </form>
  );
}

export function AutomationsPage() {
  const { t } = useI18n();
  const { user, organization } = useAuth();
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const canManage = (user?.role === "owner" || user?.role === "admin") && !organization?.readOnly;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      api<Automation[]>("/automations"),
      api<MessageTemplate[]>("/templates"),
    ])
      .then(([automationRes, templateRes]) => {
        if (cancelled) return;
        setAutomations(automationRes.data);
        setTemplates(templateRes.data);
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

  const onUpdated = useCallback((next: Automation) => {
    setAutomations((current) => current.map((item) => (item.id === next.id ? next : item)));
  }, []);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{t("automations.title")}</h1>
        <p className="mt-1 text-sm text-muted">{t("automations.subtitle")}</p>
      </div>

      {loading && automations.length === 0 ? (
        <LoadingBlock />
      ) : error && automations.length === 0 ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />
      ) : automations.length === 0 ? (
        <div className="card p-8 text-center text-sm text-muted">{t("automations.empty")}</div>
      ) : (
        <div className="space-y-5">
          {automations.map((automation) => (
            <AutomationCard
              key={automation.id}
              automation={automation}
              templates={templates}
              canManage={canManage}
              onUpdated={onUpdated}
            />
          ))}
        </div>
      )}

      <p className="flex items-start gap-2 rounded-xl border border-line bg-white px-4 py-3 text-xs leading-relaxed text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {t("automations.note")}
      </p>
    </div>
  );
}
