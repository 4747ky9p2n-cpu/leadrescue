import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CheckCircle2, Clock, MessageSquareText, Phone, PhoneMissed, UserPlus } from "lucide-react";
import { api, buildQuery } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { formatDayShort, formatDuration, formatNumber } from "../lib/format";
import type { AnalyticsOverview, LeadStatus } from "../lib/types";
import { leadStatusColors } from "../components/StatusBadge";
import { ErrorBlock, LoadingBlock, PageHeader } from "../components/ui";

type RangeKey = "7" | "30" | "90";
const RANGE_KEYS: RangeKey[] = ["7", "30", "90"];
const CALL_STATUSES = ["answered", "missed", "busy", "declined", "failed"] as const;

const COLORS = {
  blue: "#3678F6",
  green: "#16A36A",
  orange: "#F59E0B",
  navy: "#213453",
  grid: "#EEF1F6",
  axis: "#7A8498",
};

const tooltipStyle = {
  borderRadius: 12,
  border: "1px solid #E6EAF2",
  boxShadow: "0 10px 30px rgba(16,27,51,0.12)",
  fontSize: 12,
  padding: "8px 12px",
};

function ChartCard({ title, subtitle, children, legend }: { title: string; subtitle: string; children: ReactNode; legend?: ReactNode }) {
  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-xs text-muted">{subtitle}</p>
        </div>
        {legend}
      </div>
      <div className="mt-4">{children}</div>
    </div>
  );
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5 text-xs text-muted">
          <span className="h-2 w-2 rounded-full" style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

export function AnalyticsPage() {
  const { t, locale } = useI18n();
  const [rangeKey, setRangeKey] = useState<RangeKey>("30");
  const [data, setData] = useState<AnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const rangeParams = useMemo(() => {
    const to = new Date();
    const from = new Date(to);
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - (Number(rangeKey) - 1));
    return { from: from.toISOString(), to: to.toISOString() };
  }, [rangeKey]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<AnalyticsOverview>(`/analytics/overview${buildQuery(rangeParams)}`);
      setData(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("analytics.error"));
    } finally {
      setLoading(false);
    }
  }, [rangeParams, t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const fmt = (value: number) => formatNumber(value, locale);
  const emptyText = t("analytics.chart.empty");
  const localize = (prefix: string, value: string) => {
    const key = `${prefix}.${value}`;
    const text = t(key);
    return text === key ? value : text;
  };

  return (
    <div>
      <PageHeader title={t("analytics.title")} subtitle={t("analytics.subtitle")} />

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex w-fit flex-wrap gap-1 rounded-xl border border-line bg-white p-1 shadow-card" role="group" aria-label={t("analytics.rangeLabel")}>
          {RANGE_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setRangeKey(key)}
              aria-pressed={rangeKey === key}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                rangeKey === key ? "bg-navy-900 text-white" : "text-muted hover:bg-bg hover:text-ink"
              }`}
            >
              {t(`dashboard.range.${key}`)}
            </button>
          ))}
        </div>
        {data ? (
          <p className="text-xs text-muted">{t("analytics.rangeShown", { from: formatDayShort(data.range.from.slice(0, 10), locale), to: formatDayShort(data.range.to.slice(0, 10), locale) })}</p>
        ) : null}
      </div>

      {loading && !data ? (
        <LoadingBlock />
      ) : error && !data ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />
      ) : data ? (
        <div className={loading ? "opacity-60 transition" : "transition"}>
          {/* KPI cards */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
            {[
              { key: "calls", label: t("analytics.kpi.calls"), value: fmt(data.totals.calls), hint: t("analytics.kpi.callsHint"), icon: Phone, tone: "bg-brand-50 text-brand-600" },
              { key: "missed", label: t("analytics.kpi.missed"), value: fmt(data.totals.missedCalls), hint: t("analytics.kpi.missedRate", { rate: fmt(data.totals.missedRate) }), icon: PhoneMissed, tone: "bg-warning/10 text-warning" },
              { key: "leads", label: t("analytics.kpi.leads"), value: fmt(data.totals.leads), hint: t("analytics.kpi.leadsFromCalls", { count: fmt(data.totals.leadsFromCalls) }), icon: UserPlus, tone: "bg-brand-50 text-brand-600" },
              { key: "converted", label: t("analytics.kpi.converted"), value: fmt(data.totals.convertedLeads), hint: t("analytics.kpi.conversionRate", { rate: fmt(data.totals.conversionRate) }), icon: CheckCircle2, tone: "bg-success/10 text-success" },
              { key: "sms", label: t("analytics.kpi.automatedSms"), value: fmt(data.totals.smsAutomated), hint: t("analytics.kpi.automatedHint"), icon: MessageSquareText, tone: "bg-success/10 text-success" },
              { key: "avg", label: t("analytics.kpi.avgResponse"), value: data.totals.avgResponseSeconds === null ? "–" : formatDuration(data.totals.avgResponseSeconds, locale), hint: t("analytics.kpi.avgResponseHint"), icon: Clock, tone: "bg-navy-800/10 text-navy-800" },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.key} className="card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-[13px] font-medium text-muted">{card.label}</p>
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${card.tone}`}>
                      <Icon className="h-4 w-4" aria-hidden />
                    </span>
                  </div>
                  <p className="mt-2.5 text-[28px] font-semibold leading-none tracking-tight text-ink tabular-nums">{card.value}</p>
                  <p className="mt-3.5 truncate text-xs text-muted" title={card.hint}>{card.hint}</p>
                </div>
              );
            })}
          </div>

          {/* Time series charts */}
          <div className="mt-6 grid gap-4 xl:grid-cols-2">
            <DailyBars
              title={t("analytics.chart.callsTitle")}
              subtitle={t("analytics.chart.callsSubtitle")}
              rows={data.daily.map((day) => ({ ...day, label: formatDayShort(day.date, locale) }))}
              empty={!data.daily.some((day) => day.calls > 0 || day.missed > 0)}
              emptyText={emptyText}
              legend={
                <Legend
                  items={[
                    { label: t("analytics.chart.legendCalls"), color: COLORS.blue },
                    { label: t("analytics.chart.legendMissed"), color: COLORS.orange },
                  ]}
                />
              }
              bars={[
                { key: "calls", name: t("analytics.chart.legendCalls"), color: COLORS.blue },
                { key: "missed", name: t("analytics.chart.legendMissed"), color: COLORS.orange },
              ]}
            />

            <DailyLines
              title={t("analytics.chart.leadsTitle")}
              subtitle={t("analytics.chart.leadsSubtitle")}
              rows={data.daily.map((day) => ({ ...day, label: formatDayShort(day.date, locale) }))}
              empty={!data.daily.some((day) => day.leads > 0 || day.converted > 0)}
              emptyText={emptyText}
              legend={
                <Legend
                  items={[
                    { label: t("analytics.chart.legendLeads"), color: COLORS.blue },
                    { label: t("analytics.chart.legendConverted"), color: COLORS.green },
                  ]}
                />
              }
              lines={[
                { key: "leads", name: t("analytics.chart.legendLeads"), color: COLORS.blue },
                { key: "converted", name: t("analytics.chart.legendConverted"), color: COLORS.green },
              ]}
            />

            {/* Leads by status */}
            <ChartCard title={t("analytics.chart.statusTitle")} subtitle={t("analytics.chart.statusSubtitle")}>
              {data.leadsByStatus.every((item) => item.count === 0) ? (
                <EmptyBox text={emptyText} />
              ) : (
                <ul className="space-y-3">
                  {data.leadsByStatus.map((item) => {
                    const total = data.leadsByStatus.reduce((sum, entry) => sum + entry.count, 0);
                    const share = total > 0 ? Math.round((item.count / total) * 100) : 0;
                    const color = leadStatusColors[item.status as LeadStatus] ?? COLORS.blue;
                    return (
                      <li key={item.status}>
                        <div className="flex items-center gap-2.5 text-sm">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
                          <span className="flex-1 truncate text-ink">{t(`leadStatus.${item.status}`)}</span>
                          <span className="font-medium text-ink tabular-nums">{fmt(item.count)}</span>
                          <span className="w-12 text-right text-xs text-muted tabular-nums">{share} %</span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg">
                          <div className="h-full rounded-full" style={{ width: `${share}%`, background: color }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </ChartCard>

            {/* Calls by status */}
            <ChartCard title={t("analytics.chart.callsStatusTitle")} subtitle={t("analytics.chart.callsStatusSubtitle")}>
              {data.callsByStatus.every((item) => item.count === 0) ? (
                <EmptyBox text={emptyText} />
              ) : (
                <ul className="space-y-3">
                  {CALL_STATUSES.map((status) => {
                    const count = data.callsByStatus.find((item) => item.status === status)?.count ?? 0;
                    const total = data.callsByStatus.reduce((sum, entry) => sum + entry.count, 0);
                    const share = total > 0 ? Math.round((count / total) * 100) : 0;
                    return (
                      <li key={status}>
                        <div className="flex items-center gap-2.5 text-sm">
                          <span className="flex-1 truncate text-ink">{t(`callStatus.${status}`)}</span>
                          <span className="font-medium text-ink tabular-nums">{fmt(count)}</span>
                          <span className="w-12 text-right text-xs text-muted tabular-nums">{share} %</span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg">
                          <div className="h-full rounded-full" style={{ width: `${share}%`, background: status === "missed" ? COLORS.orange : status === "answered" ? COLORS.green : COLORS.navy }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </ChartCard>
          </div>

          {/* SMS and automation */}
          <div className="mt-6 grid gap-4 xl:grid-cols-2">
            <div className="card p-5">
              <h2 className="text-[15px] font-semibold text-ink">{t("analytics.sms.title")}</h2>
              <p className="mt-0.5 text-xs text-muted">{t("analytics.sms.subtitle")}</p>
              <dl className="mt-4 divide-y divide-line text-sm">
                {[
                  { key: "outbound", label: t("analytics.sms.outbound"), value: data.totals.smsOutbound, tone: "text-ink" },
                  { key: "delivered", label: t("analytics.sms.delivered"), value: data.totals.smsDelivered, tone: "text-success" },
                  { key: "failed", label: t("analytics.sms.failed"), value: data.totals.smsFailed, tone: "text-danger" },
                  { key: "automated", label: t("analytics.sms.automated"), value: data.totals.smsAutomated, tone: "text-ink" },
                  { key: "inbound", label: t("analytics.sms.inbound"), value: data.totals.smsInbound, tone: "text-ink" },
                ].map((row) => (
                  <div key={row.key} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <dt className="text-muted">{row.label}</dt>
                    <dd className={`font-medium tabular-nums ${row.tone}`}>{fmt(row.value)}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="card p-5">
              <h2 className="text-[15px] font-semibold text-ink">{t("analytics.automation.title")}</h2>
              <p className="mt-0.5 text-xs text-muted">{t("analytics.automation.subtitle")}</p>
              {data.automationRuns.length === 0 && data.skipReasons.length === 0 ? (
                <EmptyBox text={t("analytics.automation.empty")} />
              ) : (
                <div className="mt-4 grid gap-5 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t("analytics.automation.runsTitle")}</p>
                    {data.automationRuns.length === 0 ? (
                      <p className="mt-2 text-sm text-muted">{t("analytics.automation.empty")}</p>
                    ) : (
                      <ul className="mt-2.5 space-y-2 text-sm">
                        {data.automationRuns.map((run) => (
                          <li key={run.state} className="flex items-center justify-between gap-3">
                            <span className="text-ink">{localize("analytics.state", run.state)}</span>
                            <span className="font-medium text-ink tabular-nums">{fmt(run.count)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t("analytics.automation.skipTitle")}</p>
                    {data.skipReasons.length === 0 ? (
                      <p className="mt-2 text-sm text-muted">{t("analytics.automation.noSkips")}</p>
                    ) : (
                      <ul className="mt-2.5 space-y-2 text-sm">
                        {data.skipReasons.map((item) => (
                          <li key={item.reason ?? "unknown"} className="flex items-center justify-between gap-3">
                            <span className="text-ink">{localize("analytics.reason", item.reason ?? "unknown")}</span>
                            <span className="font-medium text-ink tabular-nums">{fmt(item.count)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <p className="mt-5 rounded-xl border border-line bg-white px-4 py-3 text-xs leading-relaxed text-muted">{t("analytics.note")}</p>
        </div>
      ) : null}

      {error && data ? (
        <p className="mt-4 rounded-xl bg-danger/10 px-4 py-2.5 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function EmptyBox({ text }: { text: string }) {
  return <div className="flex h-[200px] items-center justify-center text-sm text-muted">{text}</div>;
}

interface DailyRow {
  label: string;
  [key: string]: string | number;
}

function DailyBars({
  title,
  subtitle,
  rows,
  empty,
  emptyText,
  legend,
  bars,
}: {
  title: string;
  subtitle: string;
  rows: DailyRow[];
  empty: boolean;
  emptyText: string;
  legend: ReactNode;
  bars: { key: string; name: string; color: string }[];
}) {
  return (
    <ChartCard title={title} subtitle={subtitle} legend={legend}>
      {empty ? (
        <EmptyBox text={emptyText} />
      ) : (
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={rows} margin={{ top: 6, right: 6, left: -18, bottom: 0 }} barCategoryGap="28%">
            <CartesianGrid stroke={COLORS.grid} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: COLORS.axis }} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: COLORS.axis }} tickLine={false} axisLine={false} width={46} />
            <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#F5F7FB" }} />
            {bars.map((bar) => (
              <Bar key={bar.key} dataKey={bar.key} name={bar.name} fill={bar.color} radius={[4, 4, 0, 0]} maxBarSize={18} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      )}
    </ChartCard>
  );
}

function DailyLines({
  title,
  subtitle,
  rows,
  empty,
  emptyText,
  legend,
  lines,
}: {
  title: string;
  subtitle: string;
  rows: DailyRow[];
  empty: boolean;
  emptyText: string;
  legend: ReactNode;
  lines: { key: string; name: string; color: string }[];
}) {
  return (
    <ChartCard title={title} subtitle={subtitle} legend={legend}>
      {empty ? (
        <EmptyBox text={emptyText} />
      ) : (
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={rows} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={COLORS.grid} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: COLORS.axis }} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: COLORS.axis }} tickLine={false} axisLine={false} width={46} />
            <Tooltip contentStyle={tooltipStyle} />
            {lines.map((line) => (
              <Line key={line.key} type="monotone" dataKey={line.key} name={line.name} stroke={line.color} strokeWidth={2} dot={false} activeDot={{ r: 3.5 }} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </ChartCard>
  );
}
