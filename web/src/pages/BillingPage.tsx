import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowUpRight, Check, CircleAlert, CreditCard, Info } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { formatDate, formatNumber } from "../lib/format";
import type { BillingInfo, BillingPlanId, PlanLimits } from "../lib/types";
import { ErrorBlock, LoadingBlock, PageHeader, Spinner } from "../components/ui";

function mapError(err: unknown, t: (key: string) => string, fallbackKey: string): string {
  if (err instanceof ApiError) {
    if (err.code === "PAYMENT_NOT_AVAILABLE") return t("billing.demoNote");
    if (err.code === "BILLING_NOT_CONFIGURED") return t("billing.notConfiguredNote");
    if (err.code === "PRICE_NOT_CONFIGURED") return t("billing.error.priceNotConfigured");
    if (err.code === "NO_CUSTOMER") return t("billing.error.noCustomer");
    if (err.status === 403) return t("billing.error.forbidden");
  }
  return err instanceof Error && err.message ? err.message : t(fallbackKey);
}

export function BillingPage() {
  const { user, organization } = useAuth();
  const { t, locale } = useI18n();
  const [searchParams] = useSearchParams();
  const checkoutResult = searchParams.get("checkout");

  const [info, setInfo] = useState<BillingInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<BillingInfo>("/billing");
      setInfo(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("billing.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  // Reload the billing data when the free trial ends so the expired notice appears automatically.
  useEffect(() => {
    if (!info?.trialActive || !info.trialEndsAt) return;
    const remaining = new Date(info.trialEndsAt).getTime() - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setReloadKey((key) => key + 1), remaining + 1500);
    return () => window.clearTimeout(timer);
  }, [info?.trialActive, info?.trialEndsAt]);

  const isOwner = user?.role === "owner";

  const openCheckout = async (plan: BillingPlanId) => {
    if (busy) return;
    setBusy(`checkout:${plan}`);
    setActionError(null);
    try {
      const res = await api<{ id: string; url: string }>("/billing/checkout", { method: "POST", body: { plan } });
      window.location.assign(res.data.url);
    } catch (err) {
      setActionError(mapError(err, t, "billing.error.checkout"));
      setBusy(null);
    }
  };

  const openPortal = async () => {
    if (busy) return;
    setBusy("portal");
    setActionError(null);
    try {
      const res = await api<{ url: string }>("/billing/portal", { method: "POST" });
      window.location.assign(res.data.url);
    } catch (err) {
      setActionError(mapError(err, t, "billing.error.portal"));
      setBusy(null);
    }
  };

  if (loading && !info) return <LoadingBlock />;
  if (error && !info) return <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />;
  if (!info) return null;

  const fmt = (value: number) => formatNumber(value, locale);
  const isLive = info.mode === "live";
  const canCheckout = isOwner && isLive && info.providerConfigured;
  // A plan counts as current only with a paid subscription; during the trial (or after it) all plans can be chosen.
  const hasPaidPlan = info.subscriptionStatus === "active" || info.subscriptionStatus === "past_due";
  const trialTime = info.trialEndsAt
    ? new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: organization?.timezone || "Europe/Berlin",
      }).format(new Date(info.trialEndsAt))
    : "";
  const statusExpired = info.trialExpired;
  const statusKey = statusExpired ? "billing.status.expired" : `billing.status.${info.subscriptionStatus}`;
  const checkoutNotice = checkoutResult === "success" ? t("billing.notice.success") : checkoutResult === "cancel" ? t("billing.notice.cancel") : null;

  const usageRows: { key: string; label: string; used: number; limit: number | null }[] = [
    { key: "members", label: t("billing.usage.members"), used: info.usage.members, limit: info.limits.members },
    { key: "phoneNumbers", label: t("billing.usage.phoneNumbers"), used: info.usage.phoneNumbers, limit: info.limits.phoneNumbers },
    { key: "automations", label: t("billing.usage.automations"), used: info.usage.automations, limit: info.limits.automations },
    { key: "smsSent", label: t("billing.usage.smsSent"), used: info.usage.smsSent, limit: null },
  ];

  return (
    <div>
      <PageHeader title={t("billing.title")} subtitle={t("billing.subtitle")} />

      {checkoutNotice ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl border border-line bg-brand-50 px-4 py-3 text-sm leading-relaxed text-brand-700" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {checkoutNotice}
        </p>
      ) : null}

      {isLive && info.trialActive ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl border border-line bg-brand-50 px-4 py-3 text-sm leading-relaxed text-brand-700" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {t("billing.trial.active", { time: trialTime })}
        </p>
      ) : null}

      {isLive && info.trialExpired ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl bg-danger/10 px-4 py-3 text-sm leading-relaxed text-danger" role="alert">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {t("billing.trial.expired")}
        </p>
      ) : null}

      {!isLive ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm leading-relaxed text-warning" role="note">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {t("billing.demoNote")}
        </p>
      ) : !info.providerConfigured ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm leading-relaxed text-warning" role="note">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {t("billing.notConfiguredNote")}
        </p>
      ) : null}

      {actionError ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {actionError}
        </p>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Current subscription */}
        <div className="card p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">{t("billing.currentTitle")}</h2>
              <p className="mt-0.5 text-xs text-muted">{t("billing.currentSubtitle")}</p>
            </div>
            <CreditCard className="h-4 w-4 text-muted" aria-hidden />
          </div>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">{t("billing.currentPlanLabel")}</dt>
              <dd className="font-medium text-ink">{hasPaidPlan ? t(`layout.plan.${info.plan}`) : t("billing.planNone")}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">{t("billing.statusLabel")}</dt>
              <dd>
                <span className={`chip ${statusExpired || info.subscriptionStatus === "past_due" ? "bg-danger/10 text-danger" : info.subscriptionStatus === "active" ? "bg-success/10 text-success" : info.subscriptionStatus === "trialing" ? "bg-brand-50 text-brand-600" : "bg-bg text-muted"}`}>
                  {t(statusKey)}
                </span>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">{t("billing.periodLabel")}</dt>
              <dd className="text-ink">{info.currentPeriodEnd ? formatDate(info.currentPeriodEnd, locale, organization?.timezone) : "–"}</dd>
            </div>
          </dl>
          {info.cancelAtPeriodEnd ? <p className="mt-4 rounded-xl bg-warning/10 px-3.5 py-2.5 text-xs leading-relaxed text-warning">{t("billing.cancelAtPeriodEnd")}</p> : null}
          {isOwner && info.hasCustomer && info.providerConfigured ? (
            <div className="mt-5 flex justify-end border-t border-line pt-4">
              <button type="button" className="btn-secondary" onClick={() => void openPortal()} disabled={busy !== null}>
                {busy === "portal" ? <Spinner /> : <ArrowUpRight className="h-4 w-4" aria-hidden />}
                {t("billing.portalButton")}
              </button>
            </div>
          ) : null}
        </div>

        {/* Usage */}
        <div className="card p-5">
          <h2 className="text-[15px] font-semibold text-ink">{t("billing.usage.title")}</h2>
          <p className="mt-0.5 text-xs text-muted">{t("billing.usage.subtitle", { period: info.usage.period })}</p>
          <ul className="mt-4 space-y-4">
            {usageRows.map((row) => {
              const percent = row.limit ? Math.min(100, Math.round((row.used / row.limit) * 100)) : null;
              const over = row.limit !== null && row.used >= row.limit;
              return (
                <li key={row.key}>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-ink">{row.label}</span>
                    <span className={`tabular-nums ${over ? "font-medium text-warning" : "text-muted"}`}>
                      {row.limit === null ? fmt(row.used) : t("billing.usage.of", { used: fmt(row.used), limit: fmt(row.limit) })}
                    </span>
                  </div>
                  {percent !== null ? (
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg">
                      <div className={`h-full rounded-full ${over ? "bg-warning" : "bg-brand-500"}`} style={{ width: `${percent}%` }} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <div className="mt-6">
        <h2 className="text-[15px] font-semibold text-ink">{t("billing.plans.title")}</h2>
        <p className="mt-0.5 text-xs text-muted">{t("billing.plans.subtitle")}</p>
        {!isOwner ? <p className="mt-2 text-xs text-muted">{t("billing.plans.onlyOwner")}</p> : null}

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {info.plans.map((plan) => {
            const isCurrent = hasPaidPlan && plan.id === info.plan;
            const limits: { key: keyof PlanLimits; label: string }[] = [
              { key: "members", label: t("billing.planLimit.members", { count: plan.limits.members }) },
              { key: "phoneNumbers", label: t("billing.planLimit.phoneNumbers", { count: plan.limits.phoneNumbers }) },
              { key: "automations", label: t("billing.planLimit.automations", { count: plan.limits.automations }) },
            ];
            return (
              <div key={plan.id} className={`card flex flex-col p-5 ${isCurrent ? "ring-2 ring-brand-500/30" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-ink">{plan.name}</h3>
                    <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular-nums">
                      {fmt(plan.priceEur)} € <span className="text-xs font-normal text-muted">{t("billing.plans.perMonth")}</span>
                    </p>
                  </div>
                  {isCurrent ? <span className="chip bg-brand-50 text-brand-600">{t("billing.plans.current")}</span> : null}
                </div>
                <ul className="mt-4 flex-1 space-y-2 text-sm">
                  {limits.map((limit) => (
                    <li key={limit.key} className="flex items-center gap-2 text-ink">
                      <Check className="h-4 w-4 shrink-0 text-success" aria-hidden />
                      {limit.label}
                    </li>
                  ))}
                </ul>
                <div className="mt-5 border-t border-line pt-4">
                  {isCurrent ? (
                    <button type="button" className="btn-secondary w-full" disabled>
                      {t("billing.plans.current")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-primary w-full"
                      disabled={!canCheckout || busy !== null}
                      onClick={() => void openCheckout(plan.id)}
                    >
                      {busy === `checkout:${plan.id}` ? <Spinner /> : <ArrowUpRight className="h-4 w-4" aria-hidden />}
                      {t("billing.plans.choose")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted">{t("billing.plans.note")}</p>
      </div>

      {loading ? <p className="mt-4 text-xs text-muted">{t("common.loading")}</p> : null}
      {error && info ? (
        <p className="mt-4 rounded-xl bg-danger/10 px-4 py-2.5 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
