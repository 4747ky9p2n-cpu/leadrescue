import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, Phone, X } from "lucide-react";
import { api, buildQuery } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { formatDateTime, formatDuration } from "../lib/format";
import type { Call, Message, PageMeta, TeamMember } from "../lib/types";
import { CallStatusBadge, LeadStatusBadge, MessageStatusBadge } from "../components/StatusBadge";
import { Avatar, EmptyState, ErrorBlock, PageHeader, Pagination, TableSkeleton } from "../components/ui";

const FOLLOW_UP_OPTIONS = ["open", "called_back", "callback_scheduled", "closed"] as const;

export function CallsPage() {
  const { organization, user } = useAuth();
  const { t, locale } = useI18n();
  const timeZone = organization?.timezone;
  const canAssign = user?.role === "owner" || user?.role === "admin";
  const [searchParams, setSearchParams] = useSearchParams();

  const [status, setStatus] = useState(() => searchParams.get("status") ?? "");
  const [assignedTo, setAssignedTo] = useState(() => searchParams.get("assignedTo") ?? "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [phoneInput, setPhoneInput] = useState("");
  const [phone, setPhone] = useState("");
  const [page, setPage] = useState(1);

  const [calls, setCalls] = useState<Call[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);

  // Debounce the phone input so typing does not fire a request per key.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPhone(phoneInput.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [phoneInput]);

  // Keep dashboard deep links working: read initial status/assignedTo from the URL once.
  useEffect(() => {
    const urlStatus = searchParams.get("status");
    const urlAssigned = searchParams.get("assignedTo");
    if (urlStatus) setStatus(urlStatus);
    if (urlAssigned) setAssignedTo(urlAssigned);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    api<TeamMember[]>("/team")
      .then((res) => setTeam(res.data))
      .catch(() => setTeam([]));
  }, []);

  const fromIso = useMemo(() => (from ? new Date(`${from}T00:00:00`).toISOString() : undefined), [from]);
  const toIso = useMemo(() => {
    if (!to) return undefined;
    const date = new Date(`${to}T00:00:00`);
    date.setDate(date.getDate() + 1);
    return date.toISOString();
  }, [to]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQuery({
        status: status || undefined,
        assignedTo: assignedTo || undefined,
        from: fromIso,
        to: toIso,
        phone: phone || undefined,
        page,
        pageSize: 15,
      });
      const res = await api<Call[]>(`/calls${qs}`);
      setCalls(res.data);
      setMeta(res.meta ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.errorTitle"));
    } finally {
      setLoading(false);
    }
  }, [status, assignedTo, fromIso, toIso, phone, page, t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const syncUrl = (next: { status?: string; assignedTo?: string }) => {
    const params = new URLSearchParams(searchParams);
    const nextStatus = next.status ?? status;
    const nextAssigned = next.assignedTo ?? assignedTo;
    if (nextStatus) params.set("status", nextStatus);
    else params.delete("status");
    if (nextAssigned) params.set("assignedTo", nextAssigned);
    else params.delete("assignedTo");
    setSearchParams(params, { replace: true });
  };

  const resetFilters = () => {
    setStatus("");
    setAssignedTo("");
    setFrom("");
    setTo("");
    setPhoneInput("");
    setPhone("");
    setPage(1);
    setSearchParams({}, { replace: true });
  };

  const hasFilters = Boolean(status || assignedTo || from || to || phoneInput);

  return (
    <div>
      <PageHeader title={t("calls.title")} subtitle={t("calls.subtitle")} />

      <div className="card mb-4 p-4">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <div>
            <label className="label" htmlFor="call-status">
              {t("calls.filter.status")}
            </label>
            <select
              id="call-status"
              className="input"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
                syncUrl({ status: event.target.value });
              }}
            >
              <option value="">{t("calls.filter.allStatuses")}</option>
              {(["answered", "missed", "busy", "declined", "failed"] as const).map((option) => (
                <option key={option} value={option}>
                  {t(`callStatus.${option}`)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="label" htmlFor="call-assigned">
              {t("calls.filter.assigned")}
            </label>
            <select
              id="call-assigned"
              className="input"
              value={assignedTo}
              onChange={(event) => {
                setAssignedTo(event.target.value);
                setPage(1);
                syncUrl({ assignedTo: event.target.value });
              }}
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
            <label className="label" htmlFor="call-from">
              {t("calls.filter.from")}
            </label>
            <input
              id="call-from"
              type="date"
              className="input"
              value={from}
              max={to || undefined}
              onChange={(event) => {
                setFrom(event.target.value);
                setPage(1);
              }}
            />
          </div>

          <div>
            <label className="label" htmlFor="call-to">
              {t("calls.filter.to")}
            </label>
            <input
              id="call-to"
              type="date"
              className="input"
              value={to}
              min={from || undefined}
              onChange={(event) => {
                setTo(event.target.value);
                setPage(1);
              }}
            />
          </div>

          <div>
            <label className="label" htmlFor="call-phone">
              {t("calls.filter.phone")}
            </label>
            <input
              id="call-phone"
              type="search"
              className="input"
              placeholder={t("calls.filter.phonePlaceholder")}
              value={phoneInput}
              onChange={(event) => setPhoneInput(event.target.value)}
            />
          </div>
        </div>

        {hasFilters ? (
          <div className="mt-3 flex justify-end">
            <button type="button" className="btn-ghost h-8 px-3 text-xs" onClick={resetFilters}>
              <X className="h-3.5 w-3.5" aria-hidden />
              {t("calls.filter.reset")}
            </button>
          </div>
        ) : null}
      </div>

      {loading && calls.length === 0 ? (
        <div className="card overflow-hidden">
          <TableSkeleton cols={7} />
        </div>
      ) : error && calls.length === 0 ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : calls.length === 0 ? (
        <div className="card">
          <EmptyState
            title={t("calls.empty.title")}
            text={t("calls.empty.text")}
            action={
              hasFilters ? (
                <button type="button" className="btn-secondary" onClick={resetFilters}>
                  {t("calls.filter.reset")}
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className={`card overflow-hidden ${loading ? "opacity-60 transition" : "transition"}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-bg/60 text-xs uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">{t("calls.col.caller")}</th>
                  <th className="px-4 py-3 font-medium">{t("calls.col.datetime")}</th>
                  <th className="px-4 py-3 font-medium">{t("calls.col.duration")}</th>
                  <th className="px-4 py-3 font-medium">{t("calls.col.status")}</th>
                  <th className="px-4 py-3 font-medium">{t("calls.col.lead")}</th>
                  <th className="px-4 py-3 font-medium">{t("calls.col.assigned")}</th>
                  <th className="px-4 py-3 font-medium">{t("calls.col.followUp")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("calls.col.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {calls.map((call) => (
                  <tr
                    key={call.id}
                    className="cursor-pointer transition hover:bg-bg/50"
                    onClick={() => setSelectedCallId(call.id)}
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-ink">{call.callerName ?? "–"}</p>
                      <p className="mt-0.5 font-mono text-xs text-muted">{call.callerNumber}</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-ink">
                      <p>{formatDateTime(call.startedAt, locale, timeZone)}</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-muted">{formatDuration(call.duration, locale)}</td>
                    <td className="px-4 py-3.5">
                      <CallStatusBadge status={call.status} />
                    </td>
                    <td className="px-4 py-3.5" onClick={(event) => event.stopPropagation()}>
                      {call.lead ? (
                        <Link to={`/leads/${call.lead.id}`} className="inline-flex items-center gap-1.5 text-brand-600 hover:text-brand-700">
                          <span className="max-w-[140px] truncate font-medium">{call.lead.name ?? call.callerNumber}</span>
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      ) : (
                        <span className="text-muted">–</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      {call.assignedUser ? (
                        <span className="inline-flex items-center gap-2">
                          <Avatar name={call.assignedUser.name} size="sm" />
                          <span className="text-ink">{call.assignedUser.name}</span>
                        </span>
                      ) : (
                        <span className="text-muted">{t("common.unassigned")}</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-muted">
                      {call.followUpStatus ? t(`calls.followUp.${call.followUpStatus}`) : "–"}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        className="btn-secondary h-8 px-3 text-xs"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedCallId(call.id);
                        }}
                      >
                        {t("calls.open")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {meta ? (
            <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} pageSize={meta.pageSize} onPage={setPage} />
          ) : null}
        </div>
      )}

      {selectedCallId ? (
        <CallDrawer
          callId={selectedCallId}
          team={team}
          canAssign={canAssign}
          timeZone={timeZone}
          onClose={() => setSelectedCallId(null)}
          onChanged={() => setReloadKey((k) => k + 1)}
        />
      ) : null}
    </div>
  );
}

function CallDrawer({
  callId,
  team,
  canAssign,
  timeZone,
  onClose,
  onChanged,
}: {
  callId: string;
  team: TeamMember[];
  canAssign: boolean;
  timeZone?: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const [call, setCall] = useState<Call | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [patchError, setPatchError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<Call>(`/calls/${callId}`)
      .then((res) => {
        if (!cancelled) setCall(res.data);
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
  }, [callId, t]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const patch = async (body: { assignedUserId?: string | null; followUpStatus?: string | null }) => {
    if (!call || saving) return;
    setSaving(true);
    setPatchError(null);
    try {
      const res = await api<Call>(`/calls/${call.id}`, { method: "PATCH", body });
      setCall((previous) => (previous ? { ...previous, ...res.data, messages: previous.messages } : res.data));
      onChanged();
    } catch (err) {
      setPatchError(err instanceof Error ? err.message : t("calls.patchError"));
    } finally {
      setSaving(false);
    }
  };

  const messages: Message[] = call?.messages ?? [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={t("calls.detail.title")}>
      <button type="button" className="absolute inset-0 bg-navy-950/40" aria-label={t("common.close")} onClick={onClose} />
      <div className="relative flex h-full w-full max-w-md flex-col bg-white shadow-pop">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold text-ink">{t("calls.detail.title")}</h2>
          <button ref={closeRef} type="button" className="rounded-lg p-2 text-muted hover:bg-bg hover:text-ink" onClick={onClose} aria-label={t("common.close")}>
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {loading ? (
            <div className="space-y-4" aria-hidden>
              <div className="h-6 w-40 animate-pulse rounded-full bg-bg" />
              <div className="h-4 w-28 animate-pulse rounded-full bg-bg" />
              <div className="h-24 w-full animate-pulse rounded-xl bg-bg" />
              <div className="h-24 w-full animate-pulse rounded-xl bg-bg" />
            </div>
          ) : error ? (
            <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">
              {error}
            </p>
          ) : call ? (
            <div className="space-y-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-semibold text-ink">{call.callerName ?? t("calls.detail.number")}</p>
                    <p className="mt-0.5 font-mono text-sm text-muted">{call.callerNumber}</p>
                  </div>
                  <CallStatusBadge status={call.status} />
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-bg/50 p-4 text-sm">
                <div>
                  <dt className="text-xs text-muted">{t("calls.detail.started")}</dt>
                  <dd className="mt-0.5 font-medium text-ink">{formatDateTime(call.startedAt, locale, timeZone)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">{t("calls.detail.duration")}</dt>
                  <dd className="mt-0.5 font-medium text-ink">{formatDuration(call.duration, locale)}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-xs text-muted">{t("calls.detail.line")}</dt>
                  <dd className="mt-0.5 font-medium text-ink">
                    {call.phoneNumber ? `${call.phoneNumber.label ?? t("calls.detail.line")} · ${call.phoneNumber.number}` : "–"}
                  </dd>
                </div>
              </dl>

              <div>
                <p className="label">{t("calls.detail.lead")}</p>
                {call.lead ? (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-line p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{call.lead.name ?? call.callerNumber}</p>
                      <div className="mt-1">
                        <LeadStatusBadge status={call.lead.status} />
                      </div>
                    </div>
                    <Link to={`/leads/${call.lead.id}`} className="btn-secondary h-9 shrink-0 px-3 text-xs">
                      {t("calls.detail.openLead")}
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                    </Link>
                  </div>
                ) : (
                  <p className="text-sm text-muted">{t("calls.detail.noLead")}</p>
                )}
              </div>

              <div>
                <label className="label" htmlFor="drawer-assigned">
                  {t("calls.detail.assigned")}
                </label>
                <select
                  id="drawer-assigned"
                  className="input"
                  disabled={!canAssign || saving}
                  value={call.assignedUserId ?? ""}
                  onChange={(event) => void patch({ assignedUserId: event.target.value || null })}
                >
                  <option value="">{t("common.unassigned")}</option>
                  {team.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="label" htmlFor="drawer-followup">
                  {t("calls.detail.followUp")}
                </label>
                <select
                  id="drawer-followup"
                  className="input"
                  disabled={saving}
                  value={call.followUpStatus ?? ""}
                  onChange={(event) => void patch({ followUpStatus: event.target.value || null })}
                >
                  <option value="">{t("calls.followUp.none")}</option>
                  {FOLLOW_UP_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {t(`calls.followUp.${option}`)}
                    </option>
                  ))}
                </select>
              </div>

              {patchError ? (
                <p className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
                  {patchError}
                </p>
              ) : null}

              <div>
                <p className="label">{t("calls.detail.messages")}</p>
                {messages.length === 0 ? (
                  <p className="text-sm text-muted">{t("calls.detail.noMessages")}</p>
                ) : (
                  <ul className="space-y-2.5">
                    {messages.map((message) => (
                      <li
                        key={message.id}
                        className={`rounded-xl px-3.5 py-2.5 text-sm ${
                          message.direction === "outbound" ? "bg-brand-50 text-ink" : "border border-line bg-white text-ink"
                        }`}
                      >
                        <p className="leading-relaxed">{message.content}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                          <span>{formatDateTime(message.createdAt, locale, timeZone)}</span>
                          <MessageStatusBadge status={message.status} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <p className="flex items-start gap-2 rounded-xl bg-warning/10 px-3.5 py-2.5 text-xs leading-relaxed text-warning">
                <Phone className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                {t("calls.detail.demoNote")}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
