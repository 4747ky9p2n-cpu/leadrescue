import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  LayoutGrid,
  MessageSquare,
  Plus,
  Rows3,
  Search,
  UserPlus,
  X,
} from "lucide-react";
import { api, buildQuery } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { formatDate, formatDateTime } from "../lib/format";
import type { Lead, LeadStatus, PageMeta, TeamMember } from "../lib/types";
import { LeadStatusBadge } from "../components/StatusBadge";
import { Avatar, EmptyState, ErrorBlock, LoadingBlock, PageHeader, Pagination, Spinner, TableSkeleton } from "../components/ui";

const LEAD_STATUSES: LeadStatus[] = ["new", "contacted", "callback_scheduled", "interested", "converted", "lost"];
const SORT_FIELDS = ["createdAt", "updatedAt", "name", "status", "nextCallbackAt"] as const;
type SortField = (typeof SORT_FIELDS)[number];
type ViewMode = "table" | "cards";

export function LeadsPage() {
  const { organization, user } = useAuth();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const timeZone = organization?.timezone;
  const canAssign = user?.role === "owner" || user?.role === "admin";
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") ?? "";
  const status = searchParams.get("status") ?? "";
  const assignedTo = searchParams.get("assignedTo") ?? "";
  const sortParam = searchParams.get("sort");
  const sort: SortField = SORT_FIELDS.includes(sortParam as SortField) ? (sortParam as SortField) : "createdAt";
  const order = searchParams.get("order") === "asc" ? "asc" : "desc";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [view, setView] = useState<ViewMode>(() => (localStorage.getItem("missedlead.leads.view") === "cards" ? "cards" : "table"));
  const [searchInput, setSearchInput] = useState(q);

  const [leads, setLeads] = useState<Lead[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    localStorage.setItem("missedlead.leads.view", view);
  }, [view]);

  useEffect(() => {
    api<TeamMember[]>("/team")
      .then((res) => setTeam(res.data))
      .catch(() => setTeam([]));
  }, []);

  const updateParams = useCallback(
    (patch: Record<string, string | undefined>) => {
      const next = new URLSearchParams(searchParams);
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (!("page" in patch)) next.delete("page");
      if (next.get("page") === "1") next.delete("page");
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // Debounced search -> URL
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = searchInput.trim();
      if (trimmed !== q) updateParams({ q: trimmed || undefined });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput, q, updateParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQuery({
        q: q || undefined,
        status: status || undefined,
        assignedTo: assignedTo || undefined,
        sort,
        order,
        page,
        pageSize: view === "cards" ? 12 : 15,
      });
      const res = await api<Lead[]>(`/leads${qs}`);
      setLeads(res.data);
      setMeta(res.meta ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.errorTitle"));
    } finally {
      setLoading(false);
    }
  }, [q, status, assignedTo, sort, order, page, view, t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const statusCounts = meta?.statusCounts ?? {};
  const totalAll = useMemo(() => Object.values(statusCounts).reduce((sum, count) => sum + count, 0), [statusCounts]);
  const hasFilters = Boolean(q || status || assignedTo);

  const resetFilters = () => {
    setSearchInput("");
    setSearchParams({}, { replace: true });
  };

  const toggleOrder = () => updateParams({ order: order === "desc" ? "asc" : "desc", sort });

  const onPage = (nextPage: number) => updateParams({ page: String(nextPage) });

  return (
    <div>
      <PageHeader
        title={t("leads.title")}
        subtitle={t("leads.subtitle")}
        actions={
          <>
            <div className="inline-flex rounded-xl border border-line bg-white p-1 shadow-card" role="group" aria-label={t("leads.view.table")}>
              <button
                type="button"
                onClick={() => {
                  setView("table");
                  updateParams({ page: undefined });
                }}
                aria-pressed={view === "table"}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  view === "table" ? "bg-navy-900 text-white" : "text-muted hover:text-ink"
                }`}
              >
                <Rows3 className="h-3.5 w-3.5" aria-hidden />
                {t("leads.view.table")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setView("cards");
                  updateParams({ page: undefined });
                }}
                aria-pressed={view === "cards"}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  view === "cards" ? "bg-navy-900 text-white" : "text-muted hover:text-ink"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
                {t("leads.view.cards")}
              </button>
            </div>
            <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden />
              {t("leads.new")}
            </button>
          </>
        }
      />

      {/* Status tabs */}
      <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => updateParams({ status: undefined })}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
            !status ? "border-navy-900 bg-navy-900 text-white" : "border-line bg-white text-muted hover:text-ink"
          }`}
        >
          {t("leads.filter.allStatuses")}
          <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${!status ? "bg-white/15 text-white" : "bg-bg text-muted"}`}>
            {totalAll}
          </span>
        </button>
        {LEAD_STATUSES.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => updateParams({ status: option })}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
              status === option ? "border-navy-900 bg-navy-900 text-white" : "border-line bg-white text-muted hover:text-ink"
            }`}
          >
            {t(`leadStatus.${option}`)}
            <span
              className={`rounded-full px-1.5 text-[11px] tabular-nums ${
                status === option ? "bg-white/15 text-white" : "bg-bg text-muted"
              }`}
            >
              {statusCounts[option] ?? 0}
            </span>
          </button>
        ))}
      </div>

      {/* Filter row */}
      <div className="card mb-4 p-4">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1.6fr_1fr_1fr_1.2fr_auto]">
          <div className="relative">
            <label className="label" htmlFor="lead-search">
              {t("leads.filter.search")}
            </label>
            <Search className="pointer-events-none absolute left-3 top-[34px] h-4 w-4 text-muted" aria-hidden />
            <input
              id="lead-search"
              type="search"
              className="input pl-9"
              placeholder={t("leads.filter.searchPlaceholder")}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>

          <div>
            <label className="label" htmlFor="lead-assigned">
              {t("leads.filter.assigned")}
            </label>
            <select
              id="lead-assigned"
              className="input"
              value={assignedTo}
              onChange={(event) => updateParams({ assignedTo: event.target.value || undefined })}
            >
              <option value="">{t("common.all")}</option>
              <option value="unassigned">{t("common.unassigned")}</option>
              {team.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="label" htmlFor="lead-sort">
              {t("leads.filter.sort")}
            </label>
            <select
              id="lead-sort"
              className="input"
              value={sort}
              onChange={(event) => updateParams({ sort: event.target.value, order })}
            >
              {SORT_FIELDS.map((field) => (
                <option key={field} value={field}>
                  {t(`leads.sort.${field}`)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="label">&nbsp;</span>
            <button type="button" className="btn-secondary w-full justify-between" onClick={toggleOrder} title={order === "desc" ? t("leads.sort.newest") : t("leads.sort.oldest")}>
              <span className="truncate text-sm">{order === "desc" ? t("leads.sort.newest") : t("leads.sort.oldest")}</span>
              {order === "desc" ? <ArrowDown className="h-4 w-4 text-muted" aria-hidden /> : <ArrowUp className="h-4 w-4 text-muted" aria-hidden />}
            </button>
          </div>

          <div>
            <span className="label">&nbsp;</span>
            <button type="button" className="btn-ghost w-full border border-line" onClick={resetFilters} disabled={!hasFilters}>
              <X className="h-4 w-4" aria-hidden />
              {t("calls.filter.reset")}
            </button>
          </div>
        </div>
      </div>

      {loading && leads.length === 0 ? (
        view === "table" ? (
          <div className="card overflow-hidden">
            <TableSkeleton cols={7} />
          </div>
        ) : (
          <LoadingBlock />
        )
      ) : error && leads.length === 0 ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : leads.length === 0 ? (
        <div className="card">
          <EmptyState
            title={t("leads.empty.title")}
            text={t("leads.empty.text")}
            action={
              hasFilters ? (
                <button type="button" className="btn-secondary" onClick={resetFilters}>
                  {t("calls.filter.reset")}
                </button>
              ) : (
                <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-4 w-4" aria-hidden />
                  {t("leads.new")}
                </button>
              )
            }
          />
        </div>
      ) : view === "table" ? (
        <div className={`card overflow-hidden ${loading ? "opacity-60 transition" : "transition"}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-bg/60 text-xs uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">{t("leads.col.name")}</th>
                  <th className="px-4 py-3 font-medium">{t("leads.col.phone")}</th>
                  <th className="px-4 py-3 font-medium">{t("leads.col.status")}</th>
                  <th className="px-4 py-3 font-medium">{t("leads.col.assigned")}</th>
                  <th className="px-4 py-3 font-medium">{t("leads.col.created")}</th>
                  <th className="px-4 py-3 font-medium">{t("leads.col.nextCallback")}</th>
                  <th className="px-4 py-3 font-medium">{t("leads.col.messages")}</th>
                  <th className="px-5 py-3" aria-label={t("calls.open")} />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {leads.map((lead) => (
                  <tr key={lead.id} className="group cursor-pointer transition hover:bg-bg/50" onClick={() => navigate(`/leads/${lead.id}`)}>
                    <td className="px-5 py-3.5">
                      <Link to={`/leads/${lead.id}`} className="block" onClick={(event) => event.stopPropagation()}>
                        <span className="font-medium text-ink group-hover:text-brand-600">{lead.name ?? lead.phone}</span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {lead.company ?? (lead.callId ? t("leads.source.missedCall") : t("leads.source.manual"))}
                        </span>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs text-muted">{lead.phone}</td>
                    <td className="px-4 py-3.5">
                      <LeadStatusBadge status={lead.status} />
                    </td>
                    <td className="px-4 py-3.5">
                      {lead.assignedUser ? (
                        <span className="inline-flex items-center gap-2">
                          <Avatar name={lead.assignedUser.name} size="sm" />
                          <span className="text-ink">{lead.assignedUser.name}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs text-warning">
                          <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                          {t("common.unassigned")}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-muted">{formatDate(lead.createdAt, locale, timeZone)}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-muted">
                      {lead.nextCallbackAt ? formatDateTime(lead.nextCallbackAt, locale, timeZone) : "–"}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1 text-xs text-muted">
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                        {lead._count?.messages ?? 0}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right text-muted">
                      <ChevronRight className="ml-auto h-4 w-4" aria-hidden />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {meta ? (
            <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} pageSize={meta.pageSize} onPage={onPage} />
          ) : null}
        </div>
      ) : (
        <div className={loading ? "opacity-60 transition" : "transition"}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {leads.map((lead) => (
              <Link key={lead.id} to={`/leads/${lead.id}`} className="card flex flex-col p-5 transition hover:-translate-y-0.5 hover:shadow-pop">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">{lead.name ?? lead.phone}</p>
                    <p className="mt-0.5 truncate text-xs text-muted">{lead.company ?? (lead.callId ? t("leads.source.missedCall") : t("leads.source.manual"))}</p>
                  </div>
                  <LeadStatusBadge status={lead.status} />
                </div>
                <p className="mt-3 font-mono text-xs text-muted">{lead.phone}</p>
                {lead.description ? <p className="mt-2.5 line-clamp-2 text-sm leading-relaxed text-ink/80">{lead.description}</p> : null}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    {lead.assignedUser ? (
                      <>
                        <Avatar name={lead.assignedUser.name} size="sm" />
                        {lead.assignedUser.name}
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-warning">
                        <UserPlus className="h-3.5 w-3.5" aria-hidden />
                        {t("common.unassigned")}
                      </span>
                    )}
                  </span>
                  <span>{formatDate(lead.createdAt, locale, timeZone)}</span>
                </div>
              </Link>
            ))}
          </div>
          {meta ? (
            <div className="card mt-4 overflow-hidden">
              <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} pageSize={meta.pageSize} onPage={onPage} />
            </div>
          ) : null}
        </div>
      )}

      {createOpen ? (
        <CreateLeadModal
          team={team}
          canAssign={canAssign}
          onClose={() => setCreateOpen(false)}
          onCreated={(leadId) => {
            setCreateOpen(false);
            navigate(`/leads/${leadId}`);
          }}
        />
      ) : null}
    </div>
  );
}

function CreateLeadModal({
  team,
  canAssign,
  onClose,
  onCreated,
}: {
  team: TeamMember[];
  canAssign: boolean;
  onClose: () => void;
  onCreated: (leadId: string) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [description, setDescription] = useState("");
  const [assignedUserId, setAssignedUserId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstFieldRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !phone.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api<Lead>("/leads", {
        method: "POST",
        body: {
          name: name.trim() || undefined,
          phone: phone.trim(),
          email: email.trim() || undefined,
          company: company.trim() || undefined,
          description: description.trim() || undefined,
          ...(canAssign ? { assignedUserId: assignedUserId || null } : {}),
        },
      });
      onCreated(res.data.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("leads.form.error"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t("leads.form.title")}>
      <button type="button" className="absolute inset-0 bg-navy-950/40" aria-label={t("common.close")} onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-pop">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-ink">{t("leads.form.title")}</h2>
          <button type="button" className="rounded-lg p-2 text-muted hover:bg-bg hover:text-ink" onClick={onClose} aria-label={t("common.close")}>
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="new-lead-name">
                {t("leads.form.name")}
              </label>
              <input id="new-lead-name" ref={firstFieldRef} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div>
              <label className="label" htmlFor="new-lead-phone">
                {t("leads.form.phone")} *
              </label>
              <input
                id="new-lead-phone"
                className="input"
                required
                inputMode="tel"
                placeholder="+49305550123"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor="new-lead-email">
                {t("leads.form.email")}
              </label>
              <input id="new-lead-email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="new-lead-company">
                {t("leads.form.company")}
              </label>
              <input id="new-lead-company" className="input" value={company} onChange={(e) => setCompany(e.target.value)} maxLength={120} />
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted">{t("leads.form.phoneHint")}</p>

          <div>
            <label className="label" htmlFor="new-lead-desc">
              {t("leads.form.description")}
            </label>
            <textarea
              id="new-lead-desc"
              className="input h-24 resize-none py-2.5"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={2000}
            />
          </div>

          {canAssign ? (
            <div>
              <label className="label" htmlFor="new-lead-assigned">
                {t("leads.form.assigned")}
              </label>
              <select id="new-lead-assigned" className="input" value={assignedUserId} onChange={(e) => setAssignedUserId(e.target.value)}>
                <option value="">{t("common.unassigned")}</option>
                {team.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {error ? (
            <p className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={submitting}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn-primary" disabled={submitting || !phone.trim()}>
              {submitting ? (
                <>
                  <Spinner />
                  {t("leads.form.submitting")}
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" aria-hidden />
                  {t("leads.form.submit")}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
