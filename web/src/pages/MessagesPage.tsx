import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, CheckCheck, MessageSquare, Search, Send, Info } from "lucide-react";
import { api, ApiError, buildQuery } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { formatDateTime, formatRelative } from "../lib/format";
import type { LeadStatus, Message, MessageTemplate, PageMeta, ThreadSummary } from "../lib/types";
import { LeadStatusBadge, MessageStatusBadge } from "../components/StatusBadge";
import { Avatar, EmptyState, ErrorBlock, PageHeader, Spinner } from "../components/ui";

export function MessagesPage() {
  const { organization, refreshUnread } = useAuth();
  const { t, locale } = useI18n();
  const listTimeZone = organization?.timezone;
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedLeadId = searchParams.get("lead");

  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [qInput]);

  useEffect(() => {
    api<MessageTemplate[]>("/templates")
      .then((res) => setTemplates(res.data))
      .catch(() => setTemplates([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQuery({ q: q || undefined, unread: unreadOnly ? "true" : undefined, page, pageSize: 20 });
      const res = await api<ThreadSummary[]>(`/threads${qs}`);
      setThreads(res.data);
      setMeta(res.meta ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.errorTitle"));
    } finally {
      setLoading(false);
    }
  }, [q, unreadOnly, page, t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const selectThread = (leadId: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (leadId) next.set("lead", leadId);
    else next.delete("lead");
    setSearchParams(next, { replace: true });
  };

  const markThreadReadLocally = useCallback(
    (leadId: string) => {
      setThreads((previous) => previous.map((thread) => (thread.lead.id === leadId ? { ...thread, unreadCount: 0 } : thread)));
      void refreshUnread();
    },
    [refreshUnread],
  );

  const selectedThread = useMemo(() => threads.find((thread) => thread.lead.id === selectedLeadId) ?? null, [threads, selectedLeadId]);

  return (
    <div>
      <PageHeader title={t("messages.title")} subtitle={t("messages.subtitle")} />

      <div className="mb-4 flex items-start gap-2 rounded-xl bg-warning/10 px-4 py-2.5 text-xs leading-relaxed text-warning">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {t("messages.demoNote")}
      </div>

      <div className="card grid h-[calc(100vh-250px)] min-h-[540px] overflow-hidden lg:grid-cols-[340px_1fr]">
        {/* Thread list */}
        <div className={`flex min-h-0 flex-col border-line lg:border-r ${selectedLeadId ? "hidden lg:flex" : "flex"}`}>
          <div className="space-y-2.5 border-b border-line p-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                className="input pl-9"
                placeholder={t("messages.searchPlaceholder")}
                value={qInput}
                onChange={(event) => setQInput(event.target.value)}
                aria-label={t("messages.searchPlaceholder")}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setUnreadOnly((value) => !value);
                setPage(1);
              }}
              aria-pressed={unreadOnly}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                unreadOnly ? "border-navy-900 bg-navy-900 text-white" : "border-line bg-white text-muted hover:text-ink"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${unreadOnly ? "bg-white" : "bg-brand-500"}`} />
              {t("messages.filter.unread")}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto">
            {loading && threads.length === 0 ? (
              <div className="space-y-3 p-4" aria-hidden>
                {Array.from({ length: 5 }).map((_, index) => (
                  <div key={index} className="flex gap-3">
                    <div className="h-9 w-9 animate-pulse rounded-full bg-bg" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3 w-24 animate-pulse rounded-full bg-bg" />
                      <div className="h-3 w-40 animate-pulse rounded-full bg-bg" />
                    </div>
                  </div>
                ))}
              </div>
            ) : error && threads.length === 0 ? (
              <div className="p-4">
                <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />
              </div>
            ) : threads.length === 0 ? (
              <EmptyState title={t("messages.empty.title")} text={t("messages.empty.text")} />
            ) : (
              <ul className={`divide-y divide-line ${loading ? "opacity-60" : ""}`}>
                {threads.map((thread) => {
                  const active = thread.lead.id === selectedLeadId;
                  const title = thread.lead.name ?? thread.lead.phone;
                  const outbound = thread.lastMessage.direction === "outbound";
                  return (
                    <li key={thread.lead.id}>
                      <button
                        type="button"
                        onClick={() => selectThread(thread.lead.id)}
                        className={`flex w-full items-start gap-3 px-3.5 py-3 text-left transition ${
                          active ? "bg-brand-50" : "hover:bg-bg/70"
                        }`}
                      >
                        <Avatar name={title} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className={`truncate text-sm ${thread.unreadCount > 0 ? "font-semibold text-ink" : "font-medium text-ink"}`}>{title}</p>
                            <span className="shrink-0 text-[11px] text-muted" title={formatDateTime(thread.lastMessage.createdAt, locale, listTimeZone)}>
                              {formatRelative(thread.lastMessage.createdAt, locale)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <p className={`truncate text-xs ${thread.unreadCount > 0 ? "text-ink" : "text-muted"}`}>
                              {outbound ? `${t("messages.you")}: ` : ""}
                              {thread.lastMessage.content}
                            </p>
                            {thread.unreadCount > 0 ? (
                              <span className="shrink-0 rounded-full bg-brand-500 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                                {thread.unreadCount}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {meta && meta.totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-line px-3.5 py-2.5 text-xs text-muted">
              <button type="button" className="btn-secondary h-8 px-3 text-xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {t("common.prev")}
              </button>
              <span>
                {t("common.page")} {meta.page} {t("common.of")} {meta.totalPages}
              </span>
              <button
                type="button"
                className="btn-secondary h-8 px-3 text-xs"
                disabled={page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                {t("common.next")}
              </button>
            </div>
          ) : null}
        </div>

        {/* Conversation */}
        <div className={`flex min-h-0 flex-col ${selectedLeadId ? "flex" : "hidden lg:flex"}`}>
          {selectedLeadId ? (
            <ConversationPane
              key={selectedLeadId}
              leadId={selectedLeadId}
              fallbackLead={selectedThread?.lead ?? null}
              templates={templates}
              onBack={() => selectThread(null)}
              onRead={markThreadReadLocally}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-muted">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-bg">
                <MessageSquare className="h-5 w-5" aria-hidden />
              </span>
              <p className="text-sm">{t("messages.empty.select")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface ConversationLead {
  id: string;
  name: string | null;
  phone: string;
  status: LeadStatus;
  assignedUser: { id: string; name: string } | null;
}

function ConversationPane({
  leadId,
  fallbackLead,
  templates,
  onBack,
  onRead,
}: {
  leadId: string;
  fallbackLead: ConversationLead | null;
  templates: MessageTemplate[];
  onBack: () => void;
  onRead: (leadId: string) => void;
}) {
  const { organization } = useAuth();
  const { t, locale } = useI18n();
  const timeZone = organization?.timezone;

  const [lead, setLead] = useState<ConversationLead | null>(fallbackLead);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [templateId, setTemplateId] = useState("");
  const [content, setContent] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendInfo, setSendInfo] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ lead: ConversationLead; messages: Message[] }>(`/threads/${leadId}/messages?limit=100`);
      setLead(res.data.lead);
      setMessages(res.data.messages);
      setHasMore(Boolean(res.meta?.hasMore));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("messages.error"));
    } finally {
      setLoading(false);
    }
  }, [leadId, t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  // Mark unread inbound messages as read once the thread is open.
  useEffect(() => {
    if (loading || messages.length === 0) return;
    const hasUnread = messages.some((message) => message.direction === "inbound" && !message.readAt);
    if (!hasUnread) return;
    api(`/threads/${leadId}/read`, { method: "POST" })
      .then(() => {
        setMessages((previous) => previous.map((message) => (message.direction === "inbound" ? { ...message, readAt: message.readAt ?? new Date().toISOString() } : message)));
        onRead(leadId);
      })
      .catch(() => {
        // Reading is not critical; the unread badge simply stays.
      });
  }, [loading, messages, leadId, onRead]);

  useEffect(() => {
    if (loading) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [loading, messages.length]);

  const loadEarlier = async () => {
    const oldest = messages[0];
    if (!oldest || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const res = await api<{ lead: ConversationLead; messages: Message[] }>(
        `/threads/${leadId}/messages?limit=100&before=${encodeURIComponent(oldest.createdAt)}`,
      );
      setMessages((previous) => [...res.data.messages, ...previous]);
      setHasMore(Boolean(res.meta?.hasMore));
    } catch (err) {
      setSendError(err instanceof Error ? err.message : t("messages.error"));
    } finally {
      setLoadingEarlier(false);
    }
  };

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const template = templates.find((item) => item.id === id);
    if (template) setContent(template.body);
    setSendError(null);
    setSendInfo(null);
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!content.trim() || sending) return;
    setSending(true);
    setSendError(null);
    setSendInfo(null);
    try {
      await api(`/threads/${leadId}/messages`, { method: "POST", body: { content: content.trim() } });
      setContent("");
      setTemplateId("");
      setReloadKey((key) => key + 1);
    } catch (err) {
      if (err instanceof ApiError && (err.code === "MESSAGING_NOT_CONFIGURED" || err.code === "PROVIDER_NOT_CONFIGURED")) {
        setSendInfo(t("messages.composer.disabled"));
      } else if (err instanceof ApiError && err.code === "NO_SENDER") {
        setSendError(t("messages.composer.noSender"));
      } else if (err instanceof ApiError && err.code === "OPTED_OUT") {
        setSendError(t("messages.composer.optedOut"));
      } else {
        setSendError(err instanceof Error ? err.message : t("messages.composer.error"));
      }
    } finally {
      setSending(false);
    }
  };

  const canSend = organization?.mode === "live";
  const title = lead?.name ?? lead?.phone ?? fallbackLead?.phone ?? "";
  const groupedTemplates = useMemo(() => {
    const de = templates.filter((template) => template.language === "de");
    const en = templates.filter((template) => template.language === "en");
    return { de, en };
  }, [templates]);

  return (
    <>
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
        <button type="button" className="rounded-lg p-2 text-muted hover:bg-bg hover:text-ink lg:hidden" onClick={onBack} aria-label={t("messages.back")}>
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </button>
        <Avatar name={title} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-semibold text-ink">{title}</p>
            {lead ? <LeadStatusBadge status={lead.status} /> : null}
          </div>
          <p className="truncate text-xs text-muted">
            <span className="font-mono">{lead?.phone ?? fallbackLead?.phone}</span>
            {lead?.assignedUser ? <span> · {lead.assignedUser.name}</span> : null}
          </p>
        </div>
        <Link to={`/leads/${leadId}`} className="btn-secondary hidden h-9 shrink-0 px-3 text-xs sm:inline-flex">
          {t("messages.openLead")}
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto bg-bg/40 px-4 py-5 sm:px-6">
        {loading ? (
          <div className="space-y-4" aria-hidden>
            <div className="ml-auto h-16 w-2/3 animate-pulse rounded-2xl bg-white" />
            <div className="h-14 w-3/5 animate-pulse rounded-2xl bg-white" />
            <div className="ml-auto h-16 w-1/2 animate-pulse rounded-2xl bg-white" />
          </div>
        ) : error ? (
          <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />
        ) : messages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState title={t("calls.detail.noMessages")} />
          </div>
        ) : (
          <>
            {hasMore ? (
              <div className="mb-4 text-center">
                <button type="button" className="btn-secondary h-8 px-3 text-xs" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
                  {loadingEarlier ? <Spinner /> : null}
                  {t("messages.loadEarlier")}
                </button>
              </div>
            ) : null}
            <ul className="space-y-3">
              {messages.map((message) => {
                const outbound = message.direction === "outbound";
                return (
                  <li key={message.id} className={`flex ${outbound ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm shadow-sm sm:max-w-[70%] ${
                        outbound
                          ? message.status === "failed"
                            ? "border border-danger/30 bg-danger/5 text-ink"
                            : "bg-brand-500 text-white"
                          : "border border-line bg-white text-ink"
                      }`}
                    >
                      <p className="whitespace-pre-line leading-relaxed">{message.content}</p>
                      <div className={`mt-1.5 flex flex-wrap items-center gap-2 text-[11px] ${outbound && message.status !== "failed" ? "text-white/80" : "text-muted"}`}>
                        <span title={formatDateTime(message.createdAt, locale, timeZone)}>{formatDateTime(message.createdAt, locale, timeZone)}</span>
                        {outbound ? (
                          <>
                            {message.status === "failed" ? (
                              <MessageStatusBadge status={message.status} />
                            ) : (
                              <span>{t(`msgStatus.${message.status}`)}</span>
                            )}
                            {message.isAutomated ? <span>· {t("leads.timeline.automated")}</span> : null}
                            {message.errorCode ? <span>· {t("dashboard.activity.error", { code: message.errorCode })}</span> : null}
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <CheckCheck className="h-3 w-3" aria-hidden />
                            {t("msgStatus.received")}
                          </span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      {/* Composer */}
      <form onSubmit={send} className="border-t border-line bg-white p-3.5 sm:p-4">
        <div className="mb-2.5 flex flex-wrap items-center gap-2">
          <label htmlFor="message-template" className="flex items-center gap-1.5 text-xs font-medium text-muted">
            {t("messages.composer.template")}
          </label>
          <select
            id="message-template"
            className="input h-9 w-auto max-w-[280px] flex-1 text-xs"
            value={templateId}
            onChange={(event) => applyTemplate(event.target.value)}
          >
            <option value="">{t("messages.composer.templateNone")}</option>
            {groupedTemplates.de.length > 0 ? (
              <optgroup label="Deutsch">
                {groupedTemplates.de.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {groupedTemplates.en.length > 0 ? (
              <optgroup label="English">
                {groupedTemplates.en.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </div>

        <label htmlFor="message-content" className="sr-only">
          {t("messages.composer.title")}
        </label>
        <textarea
          id="message-content"
          className="input h-20 resize-none py-2.5"
          placeholder={t("messages.composer.placeholder")}
          value={content}
          maxLength={1600}
          onChange={(event) => {
            setContent(event.target.value);
            setSendInfo(null);
          }}
        />

        {sendError ? (
          <p className="mt-2 rounded-xl bg-danger/10 px-3.5 py-2 text-xs text-danger" role="alert">
            {sendError}
          </p>
        ) : null}
        {sendInfo ? (
          <p className="mt-2 rounded-xl bg-warning/10 px-3.5 py-2 text-xs text-warning" role="status">
            {sendInfo}
          </p>
        ) : null}

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-muted">{canSend ? `${content.length} / 1600` : t("messages.composer.disabled")}</p>
          <button type="submit" className="btn-primary h-9 px-4 text-xs" disabled={!canSend || sending || !content.trim()}>
            {sending ? <Spinner /> : <Send className="h-3.5 w-3.5" aria-hidden />}
            {t("messages.composer.send")}
          </button>
        </div>
      </form>
    </>
  );
}

