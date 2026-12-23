import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, KeyRound, MonitorSmartphone, X } from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDateTime } from "../../lib/format";
import type { SessionInfo } from "../../lib/types";
import { ErrorBlock, LoadingBlock, Spinner } from "../../components/ui";

export function SecuritySection() {
  const { organization } = useAuth();
  const { t, locale } = useI18n();
  const timeZone = organization?.timezone;

  // Password form
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);

  // Sessions
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionRevoked, setSessionRevoked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadingSessions(true);
    setSessionsError(null);
    api<SessionInfo[]>("/auth/sessions")
      .then((res) => {
        if (!cancelled) setSessions(res.data);
      })
      .catch((err) => {
        if (!cancelled) setSessionsError(err instanceof Error ? err.message : t("common.errorTitle"));
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, t]);

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (savingPassword) return;
    setPasswordError(null);
    setPasswordSaved(false);

    if (newPassword.length < 8) {
      setPasswordError(t("settings.security.tooShort"));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t("settings.security.mismatch"));
      return;
    }

    setSavingPassword(true);
    try {
      await api("/auth/password/change", { method: "POST", body: { currentPassword, newPassword } });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSaved(true);
      window.setTimeout(() => setPasswordSaved(false), 3200);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : t("settings.security.passwordError"));
    } finally {
      setSavingPassword(false);
    }
  };

  const revokeSession = useCallback(
    async (sessionId: string) => {
      if (revokingId) return;
      setRevokingId(sessionId);
      setSessionError(null);
      try {
        await api(`/auth/sessions/${sessionId}`, { method: "DELETE" });
        setSessions((previous) => previous.filter((session) => session.id !== sessionId));
        setSessionRevoked(true);
        window.setTimeout(() => setSessionRevoked(false), 2400);
      } catch (err) {
        setSessionError(err instanceof Error ? err.message : t("settings.security.revokeError"));
      } finally {
        setRevokingId(null);
      }
    },
    [revokingId, t],
  );

  return (
    <div className="space-y-4">
      {/* Password */}
      <form onSubmit={changePassword} className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
              <KeyRound className="h-4 w-4" aria-hidden />
            </span>
            <h2 className="text-[15px] font-semibold text-ink">{t("settings.security.passwordTitle")}</h2>
          </div>
          {passwordSaved ? (
            <span className="chip bg-success/10 text-success" role="status">
              <Check className="h-3.5 w-3.5" aria-hidden />
              {t("settings.security.passwordSaved")}
            </span>
          ) : null}
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="pw-current">
              {t("settings.security.current")}
            </label>
            <input
              id="pw-current"
              type="password"
              autoComplete="current-password"
              className="input"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="pw-new">
              {t("settings.security.new")}
            </label>
            <input
              id="pw-new"
              type="password"
              autoComplete="new-password"
              className="input"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="pw-confirm">
              {t("settings.security.confirm")}
            </label>
            <input
              id="pw-confirm"
              type="password"
              autoComplete="new-password"
              className="input"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </div>
        </div>

        {passwordError ? (
          <p className="mt-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
            {passwordError}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end border-t border-line pt-4">
          <button type="submit" className="btn-primary" disabled={savingPassword || !currentPassword || !newPassword || !confirmPassword}>
            {savingPassword ? <Spinner /> : <KeyRound className="h-4 w-4" aria-hidden />}
            {t("settings.security.submit")}
          </button>
        </div>
      </form>

      {/* Sessions */}
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
              <MonitorSmartphone className="h-4 w-4" aria-hidden />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">{t("settings.security.sessionsTitle")}</h2>
              <p className="mt-0.5 text-xs text-muted">{t("settings.security.sessionsSubtitle")}</p>
            </div>
          </div>
          {sessionRevoked ? (
            <span className="chip bg-success/10 text-success" role="status">
              <Check className="h-3.5 w-3.5" aria-hidden />
              {t("settings.security.revoked")}
            </span>
          ) : null}
        </div>

        {sessionError ? (
          <p className="mt-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
            {sessionError}
          </p>
        ) : null}

        {loadingSessions && sessions.length === 0 ? (
          <LoadingBlock />
        ) : sessionsError && sessions.length === 0 ? (
          <div className="mt-4">
            <ErrorBlock message={sessionsError} onRetry={() => setReloadKey((key) => key + 1)} />
          </div>
        ) : sessions.length === 0 ? (
          <p className="mt-4 text-sm text-muted">{t("settings.security.noSessions")}</p>
        ) : (
          <ul className="mt-4 divide-y divide-line">
            {sessions.map((session) => (
              <li key={session.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    <span className="truncate">{session.userAgent ? session.userAgent.slice(0, 80) : t("settings.security.sessionUnknownDevice")}</span>
                    {session.current ? (
                      <span className="rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">
                        {t("settings.security.sessionCurrent")}
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {t("settings.security.sessionStarted")}: {formatDateTime(session.createdAt, locale, timeZone)} · {t("settings.security.sessionExpires")}:{" "}
                    {formatDateTime(session.expiresAt, locale, timeZone)}
                  </p>
                </div>
                {!session.current ? (
                  <button
                    type="button"
                    className="btn-secondary h-9 shrink-0 px-3 text-xs text-danger hover:bg-danger/5"
                    disabled={revokingId === session.id}
                    onClick={() => void revokeSession(session.id)}
                  >
                    {revokingId === session.id ? <Spinner /> : <X className="h-3.5 w-3.5" aria-hidden />}
                    {t("settings.security.revoke")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
