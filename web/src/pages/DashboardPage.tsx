import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CircleAlert,
  Inbox,
  MessageSquareWarning,
  Minus,
  Phone,
  PhoneMissed,
  PhoneIncoming,
  TrendingUp,
  UserPlus,
  Users,
  StickyNote,
  Send,
  MessageSquareText,
} from "lucide-react";
import { api, buildQuery } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { formatDateTime, formatDayShort, formatNumber, formatRelative, toDateInput } from "../lib/format";
import type {
  ActivityItem,
  DashboardCharts,
  DashboardKpis,
  LeadStatus,
  PendingActions,
} from "../lib/types";
import { leadStatusColors } from "../components/StatusBadge";
import { ErrorBlock, LoadingBlock, PageHeader, SkeletonCards } from "../components/ui";
import { Avatar } from "../components/ui";

type RangeKey = "today" | "7" | "30" | "90" | "custom";

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function rangeFor(key: Exclude<RangeKey, "custom">): { from: Date; to: Date } {
  const to = new Date();
  const from = startOfToday();
  if (key === "7") from.setDate(from.getDate() - 6);
  if (key === "30") from.setDate(from.getDate() - 29);
  if (key === "90") from.setDate(from.getDate() - 89);
  return { from, to };
}

interface DashboardData {
  kpis: DashboardKpis;
  charts: DashboardCharts;
  pending: PendingActions;
  activity: ActivityItem[];
}

export function DashboardPage() {
  const { organization } = useAuth();
  const { t, locale } = useI18n();
  const timeZone = organization?.timezone;

  const [rangeKey, setRangeKey] = useState<RangeKey>("30");
  const [customFrom, setCustomFrom] = useState(() => toDateInput(new Date(Date.now() - 6 * 86400000)));
  const [customTo, setCustomTo] = useState(() => toDateInput(new Date()));
  const [appliedCustom, setAppliedCustom] = useState<{ from: string; to: string } | null>(null);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const rangeParams = useMemo(() => {
    if (rangeKey === "custom" && appliedCustom) {
      const from = new Date(`${appliedCustom.from}T00:00:00`);
      const to = new Date(`${appliedCustom.to}T00:00:00`);
      to.setDate(to.getDate() + 1);
      return { from: from.toISOString(), to: to.toISOString() };
    }
    const { from, to } = rangeFor(rangeKey === "custom" ? "30" : rangeKey);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [rangeKey, appliedCustom]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const qs = buildQuery(rangeParams);
    try {
      const [kpis, charts, pending, activity] = await Promise.all([
        api<DashboardKpis>(`/dashboard/kpis${qs}`),
        api<DashboardCharts>(`/dashboard/charts${qs}`),
        api<PendingActions>("/dashboard/pending-actions"),
        api<ActivityItem[]>("/dashboard/activity?limit=12"),
      ]);
      setData({ kpis: kpis.data, charts: charts.data, pending: pending.data, activity: activity.data });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("dashboard.error"));
    } finally {
      setLoading(false);
    }
  }, [rangeParams, t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const applyCustom = () => {
    if (!customFrom || !customTo || customFrom > customTo) return;
    setAppliedCustom({ from: customFrom, to: customTo });
    setRangeKey("custom");
  };

  const rangeButtons: { key: RangeKey; label: string }[] = [
    { key: "today", label: t("dashboard.range.today") },
    { key: "7", label: t("dashboard.range.7") },
    { key: "30", label: t("dashboard.range.30") },
    { key: "90", label: t("dashboard.range.90") },
    { key: "custom", label: t("dashboard.range.custom") },
  ];

  return (
    <div>
      <PageHeader title={t("dashboard.title")} subtitle={t("dashboard.subtitle")} />

      {/* Date filter */}
      <div className="mb-6 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="inline-flex w-fit flex-wrap gap-1 rounded-xl border border-line bg-white p-1 shadow-card" role="group" aria-label={t("dashboard.range.custom")}>
          {rangeButtons.map((button) => (
            <button
              key={button.key}
              type="button"
              onClick={() => setRangeKey(button.key)}
              aria-pressed={rangeKey === button.key}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                rangeKey === button.key ? "bg-navy-900 text-white" : "text-muted hover:bg-bg hover:text-ink"
              }`}
            >
              {button.label}
            </button>
          ))}
        </div>

        {rangeKey === "custom" ? (
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label" htmlFor="dash-from">
                {t("dashboard.range.from")}
              </label>
              <input id="dash-from" type="date" className="input w-[150px]" value={customFrom} max={customTo} onChange={(e) => setCustomFrom(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="dash-to">
                {t("dashboard.range.to")}
              </label>
              <input id="dash-to" type="date" className="input w-[150px]" value={customTo} min={customFrom} onChange={(e) => setCustomTo(e.target.value)} />
            </div>
            <button type="button" className="btn-primary" onClick={applyCustom} disabled={!customFrom || !customTo || customFrom > customTo}>
              {t("dashboard.range.apply")}
            </button>
          </div>
        ) : null}
      </div>

      {loading && !data ? (
        <>
          <SkeletonCards />
          <div className="mt-6">
            <LoadingBlock />
          </div>
        </>
      ) : error && !data ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : data ? (
        <div className={loading ? "opacity-60 transition" : "transition"}>
          <KpiGrid kpis={data.kpis} locale={locale} />

          <div className="mt-6 grid gap-4 xl:grid-cols-2">
            <CallsOverTimeChart charts={data.charts} locale={locale} />
            <MissedVsAnsweredChart charts={data.charts} locale={locale} />
            <LeadDevelopmentChart charts={data.charts} locale={locale} />
            <StatusDistributionChart charts={data.charts} locale={locale} />
          </div>

          <div className="mt-6 grid gap-4 xl:grid-cols-[1.15fr_1fr]">
            <PendingActionsCard pending={data.pending} timeZone={timeZone} locale={locale} />
            <ActivityCard activity={data.activity} locale={locale} />
          </div>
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

/* ---------------------------------- KPIs ---------------------------------- */

function KpiGrid({ kpis, locale }: { kpis: DashboardKpis; locale: "de" | "en" }) {
  const { t } = useI18n();

  const cards: {
    key: string;
    label: string;
    hint: string;
    value: string;
    change?: number | null;
    icon: typeof Phone;
    tone: string;
    invert?: boolean;
  }[] = [
    {
      key: "totalCalls",
      label: t("dashboard.kpi.totalCalls"),
      hint: t("dashboard.kpi.vsPrevious"),
      value: formatNumber(kpis.totalCalls, locale),
      change: kpis.changes.totalCalls,
      icon: PhoneIncoming,
      tone: "bg-brand-50 text-brand-600",
    },
    {
      key: "missedCalls",
      label: t("dashboard.kpi.missedCalls"),
      hint: t("dashboard.kpi.missedHint"),
      value: formatNumber(kpis.missedCalls, locale),
      change: kpis.changes.missedCalls,
      icon: PhoneMissed,
      tone: "bg-warning/10 text-warning",
      invert: true,
    },
    {
      key: "recoveredLeads",
      label: t("dashboard.kpi.recoveredLeads"),
      hint: t("dashboard.kpi.recoveredHint"),
      value: formatNumber(kpis.recoveredLeads, locale),
      change: kpis.changes.recoveredLeads,
      icon: UserPlus,
      tone: "bg-success/10 text-success",
    },
    {
      key: "pendingCallbacks",
      label: t("dashboard.kpi.pendingCallbacks"),
      hint: t("dashboard.kpi.current"),
      value: formatNumber(kpis.pendingCallbacks, locale),
      icon: CalendarClock,
      tone: "bg-navy-800/10 text-navy-800",
    },
    {
      key: "convertedLeads",
      label: t("dashboard.kpi.convertedLeads"),
      hint: t("dashboard.kpi.vsPrevious"),
      value: formatNumber(kpis.convertedLeads, locale),
      change: kpis.changes.convertedLeads,
      icon: CheckCircle2,
      tone: "bg-success/10 text-success",
    },
    {
      key: "recoveryRate",
      label: t("dashboard.kpi.recoveryRate"),
      hint: t("dashboard.kpi.recoveryHint"),
      value: `${formatNumber(kpis.recoveryRate, locale)} %`,
      change: kpis.changes.recoveryRate,
      icon: TrendingUp,
      tone: "bg-brand-50 text-brand-600",
    },
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
      {cards.map((card) => {
        const Icon = card.icon;
        const change = card.change;
        const direction = change === null || change === undefined || change === 0 ? "flat" : change > 0 ? "up" : "down";
        // More missed calls is a negative trend; all other KPIs are positive when they rise.
        const sentiment = direction === "flat" ? "flat" : card.invert ? (direction === "up" ? "bad" : "good") : direction === "up" ? "good" : "bad";
        return (
          <div key={card.key} className="card p-5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[13px] font-medium text-muted">{card.label}</p>
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${card.tone}`}>
                <Icon className="h-4 w-4" aria-hidden />
              </span>
            </div>
            <p className="mt-2.5 text-[28px] font-semibold leading-none tracking-tight text-ink tabular-nums">{card.value}</p>
            <div className="mt-3.5 flex items-center gap-1.5 text-xs">
              {change !== undefined && change !== null ? (
                <span
                  className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-semibold ${
                    sentiment === "good"
                      ? "bg-success/10 text-success"
                      : sentiment === "bad"
                        ? "bg-danger/10 text-danger"
                        : "bg-bg text-muted"
                  }`}
                >
                  {direction === "up" ? (
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                  ) : direction === "down" ? (
                    <ArrowDownRight className="h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <Minus className="h-3.5 w-3.5" aria-hidden />
                  )}
                  {formatNumber(Math.abs(change), locale)} %
                </span>
              ) : null}
              <span className="truncate text-muted">{card.hint}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------------- Charts --------------------------------- */

const CHART_COLORS = {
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

function ChartEmpty() {
  const { t } = useI18n();
  return <div className="flex h-[240px] items-center justify-center text-sm text-muted">{t("dashboard.chart.empty")}</div>;
}

function hasData(charts: DashboardCharts): boolean {
  return charts.daily.some((day) => day.incoming > 0 || day.recoveredLeads > 0 || day.convertedLeads > 0);
}

function CallsOverTimeChart({ charts, locale }: { charts: DashboardCharts; locale: "de" | "en" }) {
  const { t } = useI18n();
  const rows = charts.daily.map((day) => ({ ...day, label: formatDayShort(day.date, locale) }));
  return (
    <ChartCard
      title={t("dashboard.chart.callsTitle")}
      subtitle={t("dashboard.chart.callsSubtitle")}
      legend={
        <Legend
          items={[
            { label: t("dashboard.chart.legendIncoming"), color: CHART_COLORS.blue },
            { label: t("dashboard.chart.legendMissed"), color: CHART_COLORS.orange },
          ]}
        />
      }
    >
      {!hasData(charts) ? (
        <ChartEmpty />
      ) : (
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={rows} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id="gradIncoming" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART_COLORS.blue} stopOpacity={0.22} />
                <stop offset="100%" stopColor={CHART_COLORS.blue} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: CHART_COLORS.axis }} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: CHART_COLORS.axis }} tickLine={false} axisLine={false} width={46} />
            <Tooltip contentStyle={tooltipStyle} />
            <Area type="monotone" dataKey="incoming" name={t("dashboard.chart.legendIncoming")} stroke={CHART_COLORS.blue} strokeWidth={2} fill="url(#gradIncoming)" />
            <Area type="monotone" dataKey="missed" name={t("dashboard.chart.legendMissed")} stroke={CHART_COLORS.orange} strokeWidth={2} fill="transparent" />
          </AreaChart>
        </ResponsiveContainer>
      )}
    </ChartCard>
  );
}

function MissedVsAnsweredChart({ charts, locale }: { charts: DashboardCharts; locale: "de" | "en" }) {
  const { t } = useI18n();
  const rows = charts.daily.map((day) => ({ ...day, label: formatDayShort(day.date, locale) }));
  return (
    <ChartCard
      title={t("dashboard.chart.missedAnsweredTitle")}
      subtitle={t("dashboard.chart.missedAnsweredSubtitle")}
      legend={
        <Legend
          items={[
            { label: t("dashboard.chart.legendAnswered"), color: CHART_COLORS.green },
            { label: t("dashboard.chart.legendMissed"), color: CHART_COLORS.orange },
          ]}
        />
      }
    >
      {!hasData(charts) ? (
        <ChartEmpty />
      ) : (
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={rows} margin={{ top: 6, right: 6, left: -18, bottom: 0 }} barCategoryGap="28%">
            <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: CHART_COLORS.axis }} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: CHART_COLORS.axis }} tickLine={false} axisLine={false} width={46} />
            <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#F5F7FB" }} />
            <Bar dataKey="answered" name={t("dashboard.chart.legendAnswered")} stackId="calls" fill={CHART_COLORS.green} radius={[0, 0, 0, 0]} maxBarSize={18} />
            <Bar dataKey="missed" name={t("dashboard.chart.legendMissed")} stackId="calls" fill={CHART_COLORS.orange} radius={[4, 4, 0, 0]} maxBarSize={18} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </ChartCard>
  );
}

function LeadDevelopmentChart({ charts, locale }: { charts: DashboardCharts; locale: "de" | "en" }) {
  const { t } = useI18n();
  const rows = charts.daily.map((day) => ({ ...day, label: formatDayShort(day.date, locale) }));
  return (
    <ChartCard
      title={t("dashboard.chart.conversionTitle")}
      subtitle={t("dashboard.chart.conversionSubtitle")}
      legend={
        <Legend
          items={[
            { label: t("dashboard.chart.legendRecovered"), color: CHART_COLORS.blue },
            { label: t("dashboard.chart.legendConverted"), color: CHART_COLORS.green },
          ]}
        />
      }
    >
      {!hasData(charts) ? (
        <ChartEmpty />
      ) : (
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={rows} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: CHART_COLORS.axis }} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: CHART_COLORS.axis }} tickLine={false} axisLine={false} width={46} />
            <Tooltip contentStyle={tooltipStyle} />
            <Line type="monotone" dataKey="recoveredLeads" name={t("dashboard.chart.legendRecovered")} stroke={CHART_COLORS.blue} strokeWidth={2} dot={false} activeDot={{ r: 3.5 }} />
            <Line type="monotone" dataKey="convertedLeads" name={t("dashboard.chart.legendConverted")} stroke={CHART_COLORS.green} strokeWidth={2} dot={false} activeDot={{ r: 3.5 }} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </ChartCard>
  );
}

function StatusDistributionChart({ charts, locale }: { charts: DashboardCharts; locale: "de" | "en" }) {
  const { t } = useI18n();
  const total = charts.statusDistribution.reduce((sum, item) => sum + item.count, 0);
  const data = charts.statusDistribution
    .filter((item) => item.count > 0)
    .map((item) => ({
      name: t(`leadStatus.${item.status}`),
      value: item.count,
      color: leadStatusColors[item.status as LeadStatus] ?? CHART_COLORS.blue,
    }));

  return (
    <ChartCard title={t("dashboard.chart.statusTitle")} subtitle={t("dashboard.chart.statusSubtitle")}>
      {total === 0 ? (
        <ChartEmpty />
      ) : (
        <div className="flex flex-col items-center gap-5 sm:flex-row">
          <div className="relative h-[220px] w-[220px] shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data} dataKey="value" nameKey="name" innerRadius={64} outerRadius={92} paddingAngle={2} stroke="none">
                  {data.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-semibold tracking-tight text-ink tabular-nums">{formatNumber(total, locale)}</span>
              <span className="text-[11px] text-muted">{t("dashboard.chart.total")}</span>
            </div>
          </div>
          <ul className="w-full flex-1 space-y-2.5">
            {data.map((entry) => (
              <li key={entry.name} className="flex items-center gap-2.5 text-sm">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: entry.color }} aria-hidden />
                <span className="flex-1 truncate text-ink">{entry.name}</span>
                <span className="font-medium text-ink tabular-nums">{formatNumber(entry.value, locale)}</span>
                <span className="w-12 text-right text-xs text-muted tabular-nums">
                  {formatNumber(Math.round((entry.value / total) * 100), locale)} %
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}

/* ----------------------------- Pending actions ---------------------------- */

function PendingActionsCard({
  pending,
  timeZone,
  locale,
}: {
  pending: PendingActions;
  timeZone?: string;
  locale: "de" | "en";
}) {
  const { t } = useI18n();
  interface PendingSection {
    key: string;
    title: string;
    icon: typeof CalendarClock;
    tone: string;
    count: number;
    items: { id: string; to: string; primary: string; secondary: string; secondaryTone?: string }[];
  }
  const sections: PendingSection[] = [
    {
      key: "callbacks",
      title: t("dashboard.pending.callbacks"),
      icon: CalendarClock,
      tone: "bg-warning/10 text-warning",
      count: pending.callbacks.count,
      items: pending.callbacks.items.map((item) => {
        const overdue = item.nextCallbackAt ? new Date(item.nextCallbackAt).getTime() < Date.now() : false;
        return {
          id: item.id,
          to: `/leads/${item.id}`,
          primary: item.name ?? item.phone,
          secondary: item.nextCallbackAt
            ? overdue
              ? t("dashboard.pending.overdue")
              : t("dashboard.pending.dueAt", { date: formatDateTime(item.nextCallbackAt, locale, timeZone) })
            : item.phone,
          secondaryTone: overdue ? "text-danger" : undefined,
        };
      }),
    },
    {
      key: "unassigned",
      title: t("dashboard.pending.unassigned"),
      icon: Users,
      tone: "bg-brand-50 text-brand-600",
      count: pending.unassignedLeads.count,
      items: pending.unassignedLeads.items.map((item) => ({
        id: item.id,
        to: `/leads/${item.id}`,
        primary: item.name ?? item.phone,
        secondary: t(`leadStatus.${item.status}`),
      })),
    },
    {
      key: "unanswered",
      title: t("dashboard.pending.unanswered"),
      icon: MessageSquareWarning,
      tone: "bg-brand-50 text-brand-600",
      count: pending.unansweredMessages.count,
      items: pending.unansweredMessages.items.map((item) => ({
        id: item.id,
        to: item.leadId ? `/leads/${item.leadId}` : "/leads",
        primary: item.lead?.name ?? item.lead?.phone ?? "–",
        secondary: item.content,
      })),
    },
    {
      key: "failed",
      title: t("dashboard.pending.failed"),
      icon: CircleAlert,
      tone: "bg-danger/10 text-danger",
      count: pending.failedMessages.count,
      items: pending.failedMessages.items.map((item) => ({
        id: item.id,
        to: item.leadId ? `/leads/${item.leadId}` : "/leads",
        primary: item.lead?.name ?? item.lead?.phone ?? "–",
        secondary: item.errorCode ? t("dashboard.activity.error", { code: item.errorCode }) : item.content,
        secondaryTone: "text-danger",
      })),
    },
  ];

  return (
    <div className="card p-5">
      <div className="mb-4">
        <h2 className="text-[15px] font-semibold text-ink">{t("dashboard.pending.title")}</h2>
        <p className="mt-0.5 text-xs text-muted">{t("dashboard.pending.subtitle")}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {sections.map((section) => {
          const Icon = section.icon;
          return (
            <div key={section.key} className="rounded-xl border border-line bg-bg/50 p-3.5">
              <div className="flex items-center gap-2">
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${section.tone}`}>
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                </span>
                <p className="flex-1 text-[13px] font-semibold text-ink">{section.title}</p>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    section.count > 0 ? "bg-navy-900 text-white" : "bg-bg text-muted"
                  }`}
                >
                  {section.count}
                </span>
              </div>
              {section.items.length === 0 ? (
                <p className="mt-3 text-xs text-muted">{t("dashboard.pending.empty")}</p>
              ) : (
                <ul className="mt-2.5 space-y-0.5">
                  {section.items.slice(0, 4).map((item) => (
                    <li key={item.id}>
                      <Link
                        to={item.to}
                        className="flex flex-col rounded-lg px-2 py-1.5 hover:bg-white"
                      >
                        <span className="truncate text-[13px] font-medium text-ink">{item.primary}</span>
                        <span className={`truncate text-xs ${item.secondaryTone ?? "text-muted"}`}>{item.secondary}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {section.count > 4 ? (
                <Link
                  to={section.key === "callbacks" ? "/leads?status=callback_scheduled" : section.key === "unassigned" ? "/leads?assignedTo=unassigned" : "/leads"}
                  className="mt-2 inline-block px-2 text-xs font-semibold text-brand-600 hover:text-brand-700"
                >
                  {t("dashboard.pending.viewAll")} ({section.count})
                </Link>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* -------------------------------- Activity -------------------------------- */

function activityPresentation(item: ActivityItem, t: (key: string, vars?: Record<string, string | number>) => string) {
  const metadata = item.metadata ?? {};
  const statusText = typeof metadata.to === "string" ? t(`leadStatus.${metadata.to}`) : null;
  const fromStatus = typeof metadata.from === "string" ? t(`leadStatus.${metadata.from}`) : null;

  switch (item.action) {
    case "lead.created":
      return { icon: UserPlus, tone: "bg-brand-50 text-brand-600", title: t("leads.timeline.lead.created"), detail: metadata.source === "missed_call" ? t("leads.source.missedCall") : metadata.source === "manual" ? t("leads.source.manual") : null };
    case "lead.status_changed":
      return { icon: TrendingUp, tone: "bg-warning/10 text-warning", title: t("leads.timeline.lead.status_changed"), detail: fromStatus && statusText ? `${fromStatus} → ${statusText}` : statusText };
    case "lead.assigned":
      return { icon: Users, tone: "bg-navy-800/10 text-navy-800", title: t("leads.timeline.lead.assigned"), detail: null };
    case "lead.note_added":
      return { icon: StickyNote, tone: "bg-bg text-muted", title: t("leads.timeline.lead.note_added"), detail: null };
    case "lead.updated":
      return { icon: Inbox, tone: "bg-bg text-muted", title: t("leads.timeline.lead.updated"), detail: null };
    case "message.sent":
      return { icon: Send, tone: "bg-success/10 text-success", title: t("leads.timeline.message.sent"), detail: metadata.automated ? t("dashboard.activity.automated") : null };
    case "message.received":
      return { icon: MessageSquareText, tone: "bg-brand-50 text-brand-600", title: t("leads.timeline.message.received"), detail: null };
    case "message.failed":
      return { icon: CircleAlert, tone: "bg-danger/10 text-danger", title: t("leads.timeline.message.failed"), detail: typeof metadata.errorCode === "string" ? t("dashboard.activity.error", { code: metadata.errorCode }) : null };
    case "call.missed":
      return { icon: PhoneMissed, tone: "bg-warning/10 text-warning", title: typeof metadata.callerNumber === "string" ? t("dashboard.activity.callFrom", { number: metadata.callerNumber }) : t("leads.timeline.call.missed"), detail: null };
    default: {
      const key = `activity.${item.action}`;
      const translated = t(key);
      return { icon: Inbox, tone: "bg-bg text-muted", title: translated === key ? item.action : translated, detail: null };
    }
  }
}

function ActivityCard({ activity, locale }: { activity: ActivityItem[]; locale: "de" | "en" }) {
  const { t } = useI18n();
  return (
    <div className="card p-5">
      <div className="mb-4">
        <h2 className="text-[15px] font-semibold text-ink">{t("dashboard.activity.title")}</h2>
        <p className="mt-0.5 text-xs text-muted">{t("dashboard.activity.subtitle")}</p>
      </div>
      {activity.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">{t("dashboard.activity.empty")}</p>
      ) : (
        <ol className="relative space-y-1">
          {activity.map((item) => {
            const view = activityPresentation(item, t);
            const Icon = view.icon;
            const linkTo =
              item.entityType === "lead" ? `/leads/${item.entityId}` : undefined;
            const body = (
              <div className="flex items-start gap-3 rounded-xl px-2 py-2.5 transition hover:bg-bg/70">
                <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${view.tone}`}>
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">
                    {view.title}
                    {view.detail ? <span className="font-normal text-muted"> · {view.detail}</span> : null}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                    {item.user ? (
                      <>
                        <Avatar name={item.user.name} size="sm" />
                        <span className="truncate">{item.user.name}</span>
                      </>
                    ) : (
                      <span>{t("leads.timeline.system")}</span>
                    )}
                    <span aria-hidden>·</span>
                    <span title={formatDateTime(item.createdAt, locale)}>{formatRelative(item.createdAt, locale)}</span>
                  </p>
                </div>
              </div>
            );
            return (
              <li key={item.id}>
                {linkTo ? (
                  <Link to={linkTo} className="block">
                    {body}
                  </Link>
                ) : (
                  body
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

