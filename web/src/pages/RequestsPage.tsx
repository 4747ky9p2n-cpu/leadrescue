import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Info, Mail, RefreshCw, Search, Unlink, X } from "lucide-react";
import { api, ApiError, buildQuery } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { formatDateTime } from "../lib/format";
import type { CustomerRequest, CustomerRequestStatus, GoogleIntegrationStatus, TeamMember } from "../lib/types";
import { ErrorBlock, LoadingBlock, PageHeader, Spinner } from "../components/ui";

interface SyncResult {
  fetched: number;
  created: number;
  analyzed: number;
}

const STATUSES: CustomerRequestStatus[] = ["new", "in_progress", "done"];
const CATEGORIES = ["offer", "appointment", "complaint", "invoice", "other"];

export function RequestsPage() {
  const { organization, user, refreshUnread } = useAuth();
  const { t, locale } = useI18n();
  const timeZone = organization?.timezone;
  const [searchParams, setSearchParams] = useSearchParams();
  const googleResult = searchParams.get("google");
  const q = searchParams.get("q") ?? "";
  const statusParam = searchParams.get("status") ?? "";
  const statusFilter: CustomerRequestStatus | "" = STATUSES.includes(statusParam as CustomerRequestStatus)
    ? (statusParam as CustomerRequestStatus)
    : "";

  const [requests, setRequests] = useState<CustomerRequest[]>([]);
  const [google, setGoogle] = useState<GoogleIntegrationStatus | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [aiConfigured, setAiConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(q);
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});

  const updateParams = useCallback(
    (patch: Record<string, string | undefined>) => {
      const next = new URLSearchParams(searchParams);
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // Debounced search -> URL.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = searchInput.trim();
      if (trimmed !== q) updateParams({ q: trimmed || undefined });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput, q, updateParams]);

  const isOwnerOrAdmin = user?.role === "owner" || user?.role === "admin";
  const isLive = organization?.mode === "live";
  const canManageGoogle = isOwnerOrAdmin && isLive && Boolean(google?.configured);
  const canAssign = isOwnerOrAdmin;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQuery({ q: q || undefined, status: statusFilter || undefined });
      const [requestsRes, integrationsRes, teamRes] = await Promise.all([
        api<CustomerRequest[]>(`/requests${qs}`),
        api<{ google: GoogleIntegrationStatus }>("/integrations"),
        api<TeamMember[]>("/team").catch(() => ({ data: [] as TeamMember[] })),
      ]);
      setRequests(requestsRes.data);
      setStatusCounts((requestsRes.meta?.statusCounts as Record<string, number> | undefined) ?? {});
      setGoogle(integrationsRes.data.google);
      setAiConfigured(integrationsRes.meta?.aiConfigured !== false);
      setTeam(teamRes.data);
      void refreshUnread();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("requests.loadError"));
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter, t, refreshUnread]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  // One-time notice after the Google OAuth redirect, then remove the query parameter.
  useEffect(() => {
    if (!googleResult) return;
    if (googleResult === "connected") setNotice(t("google.notice.connected"));
    else if (googleResult === "cancel") setNotice(t("google.notice.cancel"));
    else setNotice(t("google.notice.error"));
    const next = new URLSearchParams(searchParams);
    next.delete("google");
    setSearchParams(next, { replace: true });
  }, [googleResult, searchParams, setSearchParams, t]);

  const connectGoogle = async () => {
    if (busy) return;
    setBusy("connect");
    setActionError(null);
    setNotice(null);
    try {
      const res = await api<{ url: string }>("/integrations/google/connect", { method: "POST", body: {} });
      window.location.assign(res.data.url);
    } catch (err) {
      setActionError(err instanceof ApiError || err instanceof Error ? err.message : t("google.error.connect"));
      setBusy(null);
    }
  };

  const syncGoogle = async () => {
    if (busy) return;
    setBusy("sync");
    setActionError(null);
    setNotice(null);
    try {
      const res = await api<SyncResult>("/integrations/google/sync", { method: "POST", body: {} });
      setNotice(t("google.syncResult", { created: res.data.created, analyzed: res.data.analyzed }));
      setReloadKey((key) => key + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("google.error.sync"));
    } finally {
      setBusy(null);
    }
  };

  const disconnectGoogle = async () => {
    if (busy) return;
    setBusy("disconnect");
    setActionError(null);
    setNotice(null);
    try {
      await api("/integrations/google", { method: "DELETE" });
      setReloadKey((key) => key + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("google.error.disconnect"));
    } finally {
      setBusy(null);
    }
  };

  const updateRequest = async (id: string, patch: { status?: CustomerRequestStatus; assignedUserId?: string | null }) => {
    setActionError(null);
    try {
      const res = await api<CustomerRequest>(`/requests/${id}`, { method: "PATCH", body: patch });
      setRequests((items) => items.map((item) => (item.id === id ? res.data : item)));
      setStatusCounts((counts) => {
        const previous = requests.find((item) => item.id === id)?.status;
        if (!previous || previous === res.data.status) return counts;
        return { ...counts, [previous]: Math.max(0, (counts[previous] ?? 0) - 1), [res.data.status]: (counts[res.data.status] ?? 0) + 1 };
      });
      void refreshUnread();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("requests.updateError"));
    }
  };

  const categoryLabel = (category: string | null) => {
    if (!category) return t("requests.category.none");
    return CATEGORIES.includes(category) ? t(`requests.category.${category}`) : category;
  };

  const priorityLabel = (priority: number | null) => {
    if (!priority) return null;
    return [1, 2, 3].includes(priority) ? t(`requests.priority.${priority}`) : null;
  };

  return (
    <div>
      <PageHeader title={t("requests.title")} subtitle={t("requests.subtitle")} />

      {/* Google account connection */}
      <div className="card mb-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <Mail className="h-4 w-4 text-muted" aria-hidden />
              {t("google.title")}
            </h2>
            <p className="mt-0.5 text-xs text-muted">{t("google.subtitle")}</p>
          </div>
          {canManageGoogle && google?.connected ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary" onClick={() => void syncGoogle()} disabled={busy !== null}>
                {busy === "sync" ? <Spinner /> : <RefreshCw className="h-4 w-4" aria-hidden />}
                {busy === "sync" ? t("google.syncing") : t("google.sync")}
              </button>
              <button type="button" className="btn-secondary" onClick={() => void disconnectGoogle()} disabled={busy !== null}>
                {busy === "disconnect" ? <Spinner /> : <Unlink className="h-4 w-4" aria-hidden />}
                {t("google.disconnect")}
              </button>
            </div>
          ) : null}
        </div>

        <div className="mt-3 text-sm">
          {!isLive ? (
            <p className="text-muted">{t("google.demoNote")}</p>
          ) : google && !google.configured ? (
            <p className="rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-xs leading-relaxed text-warning" role="note">
              {t("google.notConfigured")}
            </p>
          ) : google?.connected ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-ink">
                {google.accountEmail ? t("google.connected", { email: google.accountEmail }) : t("google.connectedUnknown")}
                <span className="ml-2 text-xs text-muted">
                  {google.lastSyncedAt ? t("google.lastSync", { time: formatDateTime(google.lastSyncedAt, locale, timeZone) }) : t("google.neverSynced")}
                </span>
              </p>
              {!isOwnerOrAdmin ? <p className="text-xs text-muted">{t("google.onlyAdmins")}</p> : null}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {isOwnerOrAdmin ? (
                <>
                  <p className="text-xs text-muted">{t("google.subtitle")}</p>
                  <button type="button" className="btn-primary" onClick={() => void connectGoogle()} disabled={busy !== null || !canManageGoogle}>
                    {busy === "connect" ? <Spinner /> : <Mail className="h-4 w-4" aria-hidden />}
                    {t("google.connect")}
                  </button>
                </>
              ) : (
                <p className="text-xs text-muted">{t("google.onlyAdmins")}</p>
              )}
            </div>
          )}
        </div>
        {isLive && google?.configured && !aiConfigured ? (
          <p className="mt-3 rounded-xl border border-line bg-bg px-3.5 py-2.5 text-xs leading-relaxed text-muted" role="note">
            {t("google.aiMissing")}
          </p>
        ) : null}
        <p className="mt-3 text-xs text-muted">{t("google.autoSync")}</p>
      </div>

      {/* Search and status filter */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t("requests.searchPlaceholder")}
            aria-label={t("requests.searchPlaceholder")}
            className="input h-10 w-full pl-9 pr-9"
          />
          {searchInput ? (
            <button
              type="button"
              onClick={() => setSearchInput("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-muted hover:bg-bg hover:text-ink"
              aria-label={t("common.close")}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("requests.statusLabel")}>
          {(["", ...STATUSES] as (CustomerRequestStatus | "")[]).map((value) => {
            const active = statusFilter === value;
            const count =
              value === ""
                ? Object.values(statusCounts).reduce((sum, n) => sum + n, 0)
                : statusCounts[value] ?? 0;
            return (
              <button
                key={value || "all"}
                type="button"
                aria-pressed={active}
                onClick={() => updateParams({ status: value || undefined })}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  active ? "border-navy-900 bg-navy-900 text-white" : "border-line bg-white text-muted hover:text-ink"
                }`}
              >
                {value === "" ? t("requests.filter.all") : t(`requests.status.${value}`)} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {notice ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl border border-line bg-brand-50 px-4 py-3 text-sm leading-relaxed text-brand-700" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {notice}
        </p>
      ) : null}

      {actionError ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">
          {actionError}
        </p>
      ) : null}

      {loading && requests.length === 0 ? (
        <LoadingBlock />
      ) : error && requests.length === 0 ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />
      ) : requests.length === 0 ? (
        <div className="card p-8 text-center text-sm text-muted">{q || statusFilter ? t("requests.noMatches") : t("requests.empty")}</div>
      ) : (
        <div className="space-y-4">
          {requests.map((request) => {
            const priority = priorityLabel(request.priority);
            const canEditRequest = canAssign || request.assignedUserId === user?.id;
            return (
              <article key={request.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-[15px] font-semibold text-ink">{request.subject || t("requests.noSubject")}</h3>
                    <p className="mt-0.5 text-xs text-muted">
                      {t("requests.from")}: {request.fromName ? `${request.fromName} <${request.fromAddress}>` : request.fromAddress} · {t("requests.received")}: {formatDateTime(request.receivedAt, locale, timeZone)} · {t(`requests.source.${request.source}`)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="chip bg-bg text-muted">{categoryLabel(request.category)}</span>
                    {priority ? (
                      <span className={`chip ${request.priority === 3 ? "bg-danger/10 text-danger" : "bg-bg text-muted"}`}>{priority}</span>
                    ) : null}
                  </div>
                </div>

                <div className="mt-3 rounded-xl bg-bg px-3.5 py-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                    {request.aiGeneratedAt ? t("requests.aiSummary") : t("requests.noSummary")}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-ink">{request.summary || request.body.slice(0, 240)}</p>
                </div>

                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer text-xs text-brand-600">{t("requests.original")}</summary>
                  <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-white p-3 text-xs leading-relaxed text-ink">{request.body}</pre>
                </details>

                <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-line pt-3">
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    {t("requests.statusLabel")}
                    <select
                      className="rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink"
                      value={request.status}
                      disabled={!canEditRequest}
                      onChange={(event) => void updateRequest(request.id, { status: event.target.value as CustomerRequestStatus })}
                    >
                      {STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {t(`requests.status.${status}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    {t("requests.assign")}
                    {canAssign ? (
                      <select
                        className="rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink"
                        value={request.assignedUserId ?? ""}
                        onChange={(event) => void updateRequest(request.id, { assignedUserId: event.target.value || null })}
                      >
                        <option value="">{t("requests.unassigned")}</option>
                        {team.map((member) => (
                          <option key={member.id} value={member.id}>
                            {member.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="py-2 text-sm text-ink">{request.assignedUser?.name ?? t("requests.unassigned")}</span>
                    )}
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
