import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  CalendarClock,
  Check,
  CircleAlert,
  Clock,
  Copy,
  Mail,
  MessageSquare,
  Phone,
  PhoneMissed,
  Send,
  Sparkles,
  StickyNote,
  UserPlus,
  Users,
} from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import {
  formatDateTime,
  formatDuration,
  formatRelative,
  fromDateTimeLocal,
  toDateTimeLocal,
} from "../lib/format";
import type { AiSuggestion, LeadDetail, LeadStatus, TeamMember, TimelineItem } from "../lib/types";
import { CallStatusBadge, LeadStatusBadge } from "../components/StatusBadge";
import { Avatar, ErrorBlock, LoadingBlock, Spinner } from "../components/ui";
import { ApiError } from "../lib/api";

const LEAD_STATUSES: LeadStatus[] = ["new", "contacted", "callback_scheduled", "interested", "converted", "lost"];

export function LeadDetailPage() {
  const { leadId = "" } = useParams();
  const navigate = useNavigate();
  const { organization, user, features } = useAuth();
  const { t, locale } = useI18n();
  const canAssign = user?.role === "owner" || user?.role === "admin";
  const timeZone = organization?.timezone;
  const readOnly = Boolean(organization?.readOnly);

  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [saving, setSaving] = useState(false);
  const [patchError, setPatchError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [callbackInput, setCallbackInput] = useState("");

  const [noteBody, setNoteBody] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const [aiSuggestion, setAiSuggestion] = useState<string | null>(null);
  const [aiGeneratedAt, setAiGeneratedAt] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiCopied, setAiCopied] = useState(false);

  const flashTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    if (!leadId) return;
    setError(null);
    try {
      const [leadRes, timelineRes] = await Promise.all([
        api<LeadDetail>(`/leads/${leadId}`),
        api<TimelineItem[]>(`/leads/${leadId}/timeline`),
      ]);
      setLead(leadRes.data);
      setTimeline(timelineRes.data);
      setCallbackInput(toDateTimeLocal(leadRes.data.nextCallbackAt));
      setAiSuggestion(leadRes.data.aiSuggestedAction ?? null);
      setAiGeneratedAt(leadRes.data.aiGeneratedAt ?? null);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 400)) {
        navigate("/leads", { replace: true });
        return;
      }
      setError(err instanceof Error ? err.message : t("leads.detail.loadError"));
    } finally {
      setLoading(false);
    }
  }, [leadId, navigate, t]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load, reloadKey]);

  useEffect(() => {
    api<TeamMember[]>("/team")
      .then((res) => setTeam(res.data))
      .catch(() => setTeam([]));
    return () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    };
  }, []);

  const flashSaved = () => {
    setSavedFlash(true);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setSavedFlash(false), 2200);
  };

  const patchLead = async (body: Record<string, unknown>) => {
    if (!lead || saving) return;
    setSaving(true);
    setPatchError(null);
    try {
      const res = await api<LeadDetail>(`/leads/${lead.id}`, { method: "PATCH", body });
      setLead((previous) => (previous ? { ...previous, ...res.data, messages: previous.messages, notes: previous.notes } : previous));
      flashSaved();
      setReloadKey((key) => key + 1);
    } catch (err) {
      setPatchError(err instanceof Error ? err.message : t("leads.detail.patchError"));
    } finally {
      setSaving(false);
    }
  };

  const addNote = async (event: FormEvent) => {
    event.preventDefault();
    if (!lead || noteSaving || !noteBody.trim()) return;
    setNoteSaving(true);
    setNoteError(null);
    try {
      await api(`/leads/${lead.id}/notes`, { method: "POST", body: { body: noteBody.trim() } });
      setNoteBody("");
      flashSaved();
      setReloadKey((key) => key + 1);
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : t("leads.detail.noteError"));
    } finally {
      setNoteSaving(false);
    }
  };

  const generateAiSuggestion = async () => {
    if (!lead || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await api<AiSuggestion>(`/leads/${lead.id}/suggest-reply`, { method: "POST" });
      setAiSuggestion(res.data.suggestion);
      setAiGeneratedAt(res.data.generatedAt);
      setAiCopied(false);
    } catch (err) {
      if (err instanceof ApiError && err.code === "AI_NOT_CONFIGURED") setAiError(t("leads.ai.notConfigured"));
      else if (err instanceof ApiError && err.code === "DEMO_READ_ONLY") setAiError(t("leads.ai.readOnly"));
      else setAiError(err instanceof Error ? err.message : t("leads.ai.error"));
    } finally {
      setAiLoading(false);
    }
  };

  const copyAiSuggestion = async () => {
    if (!aiSuggestion) return;
    try {
      await navigator.clipboard.writeText(aiSuggestion);
      setAiCopied(true);
      window.setTimeout(() => setAiCopied(false), 2000);
    } catch {
      setAiError(t("leads.ai.copyError"));
    }
  };

  const visibleTimeline = useMemo(
    () =>
      timeline.filter(
        (item) =>
          !(
            item.type === "activity" &&
            (item.data.action.startsWith("message.") || item.data.action === "lead.note_added")
          ),
      ),
    [timeline],
  );

  const memberName = (id: string | null | undefined) => {
    if (!id) return t("common.unassigned");
    return team.find((member) => member.id === id)?.name ?? t("common.unassigned");
  };

  if (loading && !lead) {
    return <LoadingBlock />;
  }
  if (error && !lead) {
    return <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />;
  }
  if (!lead) return null;

  const title = lead.name ?? lead.phone;

  return (
    <div>
      <Link to="/leads" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {t("leads.detail.back")}
      </Link>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3.5">
          <Avatar name={title} size="lg" />
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
              <LeadStatusBadge status={lead.status} />
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5" aria-hidden />
                <span className="font-mono text-xs">{lead.phone}</span>
              </span>
              {lead.company ? (
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5" aria-hidden />
                  {lead.company}
                </span>
              ) : null}
              <span>{lead.callId ? t("leads.source.missedCall") : t("leads.source.manual")}</span>
            </p>
          </div>
        </div>
        {savedFlash ? (
          <span className="chip bg-success/10 text-success" role="status">
            <Check className="h-3.5 w-3.5" aria-hidden />
            {t("leads.detail.saved")}
          </span>
        ) : null}
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[1fr_1.1fr]">
        {/* Left column */}
        <div className="space-y-4">
          {/* Status & ownership */}
          <div className="card p-5">
            <h2 className="text-[15px] font-semibold text-ink">{t("leads.detail.status")}</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="lead-status-select">
                  {t("leads.detail.status")}
                </label>
                <select
                  id="lead-status-select"
                  className="input"
                  value={lead.status}
                  disabled={saving}
                  onChange={(event) => void patchLead({ status: event.target.value })}
                >
                  {LEAD_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {t(`leadStatus.${status}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="lead-assignee-select">
                  {t("leads.detail.assigned")}
                </label>
                {canAssign ? (
                  <select
                    id="lead-assignee-select"
                    className="input"
                    value={lead.assignedUserId ?? ""}
                    disabled={saving}
                    onChange={(event) => void patchLead({ assignedUserId: event.target.value || null })}
                  >
                    <option value="">{t("common.unassigned")}</option>
                    {team.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="flex h-10 items-center gap-2 text-sm text-ink">
                    <Avatar name={lead.assignedUser?.name} size="sm" />
                    {lead.assignedUser?.name ?? t("common.unassigned")}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-4">
              <label className="label" htmlFor="lead-callback">
                {t("leads.detail.nextCallback")}
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="lead-callback"
                  type="datetime-local"
                  className="input"
                  value={callbackInput}
                  disabled={saving}
                  onChange={(event) => setCallbackInput(event.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary shrink-0"
                  disabled={saving || fromDateTimeLocal(callbackInput) === (lead.nextCallbackAt ? new Date(lead.nextCallbackAt).toISOString() : null)}
                  onClick={() => void patchLead({ nextCallbackAt: fromDateTimeLocal(callbackInput) })}
                >
                  {saving ? <Spinner /> : <CalendarClock className="h-4 w-4" aria-hidden />}
                  {t("common.save")}
                </button>
              </div>
            </div>

            {patchError ? (
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                {patchError}
              </p>
            ) : null}
          </div>

          {/* Contact + enquiry */}
          <div className="card p-5">
            <h2 className="text-[15px] font-semibold text-ink">{t("leads.detail.contact")}</h2>
            <dl className="mt-4 grid gap-x-4 gap-y-3.5 text-sm sm:grid-cols-2">
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted">
                  <Phone className="h-3.5 w-3.5" aria-hidden />
                  {t("leads.col.phone")}
                </dt>
                <dd className="mt-0.5 font-mono text-xs text-ink">{lead.phone}</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted">
                  <Mail className="h-3.5 w-3.5" aria-hidden />
                  {t("leads.detail.email")}
                </dt>
                <dd className="mt-0.5 break-all text-ink">{lead.email ?? t("common.none")}</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted">
                  <Building2 className="h-3.5 w-3.5" aria-hidden />
                  {t("leads.detail.company")}
                </dt>
                <dd className="mt-0.5 text-ink">{lead.company ?? t("common.none")}</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted">
                  <Users className="h-3.5 w-3.5" aria-hidden />
                  {t("leads.detail.assigned")}
                </dt>
                <dd className="mt-0.5 text-ink">{lead.assignedUser?.name ?? t("common.unassigned")}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{t("leads.detail.created")}</dt>
                <dd className="mt-0.5 text-ink">{formatDateTime(lead.createdAt, locale, timeZone)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{t("leads.detail.updated")}</dt>
                <dd className="mt-0.5 text-ink">{formatDateTime(lead.updatedAt, locale, timeZone)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{t("leads.detail.lastContact")}</dt>
                <dd className="mt-0.5 text-ink">{lead.lastContactAt ? formatDateTime(lead.lastContactAt, locale, timeZone) : "–"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{t("leads.detail.nextCallback")}</dt>
                <dd className="mt-0.5 text-ink">{lead.nextCallbackAt ? formatDateTime(lead.nextCallbackAt, locale, timeZone) : "–"}</dd>
              </div>
            </dl>

            <div className="mt-5 border-t border-line pt-4">
              <p className="flex items-center gap-1.5 text-xs text-muted">
                <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                {t("leads.detail.description")}
              </p>
              <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-ink">
                {lead.description ?? <span className="text-muted">{t("leads.detail.noDescription")}</span>}
              </p>
            </div>
          </div>

          {/* Original call */}
          <div className="card p-5">
            <h2 className="text-[15px] font-semibold text-ink">{t("leads.detail.originalCall")}</h2>
            {lead.call ? (
              <div className="mt-4 space-y-3.5 text-sm">
                <div className="flex flex-wrap items-center gap-2.5">
                  <CallStatusBadge status={lead.call.status} />
                  <span className="text-muted">{formatDateTime(lead.call.startedAt, locale, timeZone)}</span>
                  <span className="inline-flex items-center gap-1 text-muted">
                    <Clock className="h-3.5 w-3.5" aria-hidden />
                    {formatDuration(lead.call.duration, locale)}
                  </span>
                </div>
                <dl className="grid gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted">{t("calls.detail.number")}</dt>
                    <dd className="mt-0.5 font-mono text-xs text-ink">{lead.call.callerNumber ?? lead.phone}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">{t("calls.detail.line")}</dt>
                    <dd className="mt-0.5 text-ink">
                      {lead.call.phoneNumber ? `${lead.call.phoneNumber.label ?? ""} ${lead.call.phoneNumber.number}`.trim() : "–"}
                    </dd>
                  </div>
                </dl>
                <p className="flex items-start gap-2 rounded-xl bg-warning/10 px-3.5 py-2.5 text-xs leading-relaxed text-warning">
                  <PhoneMissed className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  {t("calls.detail.demoNote")}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted">{t("leads.detail.noCall")}</p>
            )}
          </div>
        </div>

        {/* Right column */}
        <div className="space-y-4">
          {/* Timeline + note form */}
          <div className="card p-5">
            <h2 className="text-[15px] font-semibold text-ink">{t("leads.detail.timeline")}</h2>

            <form onSubmit={addNote} className="mt-4 rounded-xl border border-line bg-bg/50 p-3.5">
              <label className="label" htmlFor="new-note">
                {t("leads.detail.addNote")}
              </label>
              <textarea
                id="new-note"
                className="input h-20 resize-none py-2.5"
                placeholder={t("leads.detail.notePlaceholder")}
                value={noteBody}
                maxLength={4000}
                onChange={(event) => setNoteBody(event.target.value)}
              />
              {noteError ? (
                <p className="mt-2 text-xs text-danger" role="alert">
                  {noteError}
                </p>
              ) : null}
              <div className="mt-2.5 flex justify-end">
                <button type="submit" className="btn-primary h-9 px-3.5 text-xs" disabled={noteSaving || !noteBody.trim()}>
                  {noteSaving ? <Spinner /> : <StickyNote className="h-3.5 w-3.5" aria-hidden />}
                  {t("leads.detail.noteSubmit")}
                </button>
              </div>
            </form>

            {visibleTimeline.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted">{t("leads.detail.timelineEmpty")}</p>
            ) : (
              <ol className="mt-5 space-y-3">
                {visibleTimeline.map((item) => (
                  <TimelineRow key={`${item.type}-${item.id}`} item={item} memberName={memberName} timeZone={timeZone} locale={locale} />
                ))}
              </ol>
            )}
          </div>

          {/* AI reply suggestion: stored separately, labelled as unchecked, never sent automatically */}
          <div className="card p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                <Sparkles className="h-4 w-4 text-muted" aria-hidden />
                {t("leads.ai.title")}
              </h2>
              {aiSuggestion ? <span className="chip bg-warning/10 text-warning">{t("leads.ai.disclaimer")}</span> : null}
            </div>

            {aiSuggestion ? (
              <>
                <p className="mt-3 whitespace-pre-line rounded-xl border border-line bg-bg/50 px-3.5 py-3 text-sm leading-relaxed text-ink">
                  {aiSuggestion}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted">
                    {aiGeneratedAt ? t("leads.ai.generatedAt", { date: formatDateTime(aiGeneratedAt, locale, timeZone) }) : null}
                  </p>
                  <button type="button" className="btn-secondary h-9 px-3.5 text-xs" onClick={() => void copyAiSuggestion()}>
                    {aiCopied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                    {aiCopied ? t("leads.ai.copied") : t("leads.ai.copy")}
                  </button>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted">{t("leads.ai.hint")}</p>
              </>
            ) : null}

            {!aiSuggestion && features.ai && !readOnly ? <p className="mt-2 text-sm leading-relaxed text-muted">{t("leads.ai.hint")}</p> : null}
            {!features.ai && !aiSuggestion ? <p className="mt-2 text-sm leading-relaxed text-muted">{t("leads.ai.notConfigured")}</p> : null}
            {readOnly && !aiSuggestion ? <p className="mt-2 text-sm leading-relaxed text-muted">{t("leads.ai.readOnly")}</p> : null}

            {features.ai && !readOnly ? (
              <div className="mt-3 flex justify-end">
                <button type="button" className="btn-primary h-9 px-3.5 text-xs" onClick={() => void generateAiSuggestion()} disabled={aiLoading}>
                  {aiLoading ? <Spinner /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
                  {aiSuggestion ? t("leads.ai.regenerate") : t("leads.ai.generate")}
                </button>
              </div>
            ) : null}

            {aiError ? (
              <p className="mt-3 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
                {aiError}
              </p>
            ) : null}
          </div>

          {/* Message composer placeholder (honest: no provider connected) */}
          <div className="card border-dashed p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <Send className="h-4 w-4 text-muted" aria-hidden />
              {t("leads.detail.composer")}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{t("leads.detail.composerDisabled")}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function TimelineRow({
  item,
  memberName,
  timeZone,
  locale,
}: {
  item: TimelineItem;
  memberName: (id: string | null | undefined) => string;
  timeZone?: string;
  locale: "de" | "en";
}) {
  const { t } = useI18n();

  if (item.type === "message") {
    const outbound = item.data.direction === "outbound";
    return (
      <li className={`flex ${outbound ? "justify-end" : "justify-start"}`}>
        <div
          className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm ${
            outbound ? "bg-brand-500 text-white" : "border border-line bg-white text-ink"
          }`}
        >
          <p className="leading-relaxed">{item.data.content}</p>
          <p className={`mt-1.5 flex flex-wrap items-center gap-2 text-[11px] ${outbound ? "text-white/75" : "text-muted"}`}>
            <span>{formatDateTime(item.timestamp, locale, timeZone)}</span>
            <span>{t(`msgStatus.${item.data.status}`)}</span>
            {item.data.isAutomated ? <span>· {t("leads.timeline.automated")}</span> : null}
          </p>
        </div>
      </li>
    );
  }

  if (item.type === "note") {
    return (
      <li className="rounded-xl border border-line bg-warning/[0.06] px-4 py-3">
        <p className="flex items-center gap-1.5 text-xs font-medium text-warning">
          <StickyNote className="h-3.5 w-3.5" aria-hidden />
          {t("leads.detail.notesTitle")}
        </p>
        <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-ink">{item.data.body}</p>
        <p className="mt-2 text-[11px] text-muted">
          {item.data.user?.name ?? t("leads.timeline.system")} · {formatDateTime(item.timestamp, locale, timeZone)}
        </p>
      </li>
    );
  }

  const { action, metadata, user } = item.data;
  const meta = metadata ?? {};
  const translationKey = `leads.timeline.${action}`;
  const translated = t(translationKey);
  const label = translated === translationKey ? action : translated;

  let detail: string | null = null;
  if (action === "lead.status_changed" && typeof meta.to === "string") {
    const fromText = typeof meta.from === "string" ? t(`leadStatus.${meta.from}`) : null;
    detail = fromText ? `${fromText} ${t("leads.timeline.to")} ${t(`leadStatus.${meta.to}`)}` : t(`leadStatus.${meta.to}`);
  } else if (action === "lead.assigned") {
    detail = `${memberName(typeof meta.from === "string" ? meta.from : null)} ${t("leads.timeline.to")} ${memberName(
      typeof meta.to === "string" ? meta.to : null,
    )}`;
  }

  const iconByAction: Record<string, typeof UserPlus> = {
    "lead.created": UserPlus,
    "lead.status_changed": ArrowUpRight,
    "lead.assigned": Users,
    "lead.updated": StickyNote,
    "call.missed": PhoneMissed,
  };
  const Icon = iconByAction[action] ?? Clock;

  return (
    <li className="flex items-start gap-2.5 px-1 py-1 text-sm">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-bg text-muted">
        <Icon className="h-3.5 w-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-ink">
          {label}
          {detail ? <span className="text-muted"> · {detail}</span> : null}
        </p>
        <p className="mt-0.5 text-xs text-muted">
          {user ? user.name : t("leads.timeline.system")} · <span title={formatDateTime(item.timestamp, locale, timeZone)}>{formatRelative(item.timestamp, locale)}</span>
        </p>
      </div>
    </li>
  );
}
