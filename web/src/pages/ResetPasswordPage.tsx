import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, KeyRound } from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { AuthShell } from "../components/AuthShell";
import { Spinner } from "../components/ui";

export function ResetPasswordPage() {
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [invalidLink, setInvalidLink] = useState(!token);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    if (password.length < 8) {
      setError(t("reset.tooShort"));
      return;
    }
    if (password !== repeat) {
      setError(t("reset.mismatch"));
      return;
    }
    setSubmitting(true);
    try {
      await api("/auth/password/reset", {
        method: "POST",
        body: { token, newPassword: password },
        skipAuthRefresh: true,
      });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setInvalidLink(true);
      } else if (err instanceof ApiError && err.status === 429) {
        setError(t("forgot.throttled"));
      } else {
        setError(t("reset.error"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-success/10 text-success">
            <CheckCircle2 className="h-5 w-5" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{t("reset.successTitle")}</h1>
          <p className="text-sm leading-relaxed text-muted">{t("reset.success")}</p>
          <Link to="/login" className="btn-primary mt-2">
            {t("reset.toLogin")}
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (invalidLink) {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-danger/10 text-danger">
            <KeyRound className="h-5 w-5" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{t("reset.invalidTitle")}</h1>
          <p className="text-sm leading-relaxed text-muted">{t("reset.invalidText")}</p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <Link to="/forgot-password" className="btn-primary">
              {t("reset.requestNew")}
            </Link>
            <Link to="/login" className="btn-secondary">
              {t("reset.toLogin")}
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight text-ink">{t("reset.title")}</h1>
      <p className="mt-1.5 text-sm text-muted">{t("reset.subtitle")}</p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="reset-password" className="label">
            {t("reset.newPassword")}
          </label>
          <input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            className="input h-11"
            placeholder="••••••••"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="reset-repeat" className="label">
            {t("reset.repeat")}
          </label>
          <input
            id="reset-repeat"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            className="input h-11"
            placeholder="••••••••"
            value={repeat}
            onChange={(event) => setRepeat(event.target.value)}
          />
        </div>
        {error ? (
          <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn-primary h-11 w-full" disabled={submitting || !password || !repeat}>
          {submitting ? (
            <>
              <Spinner />
              {t("reset.submitting")}
            </>
          ) : (
            t("reset.submit")
          )}
        </button>
      </form>
      <p className="mt-6 text-center">
        <Link to="/login" className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          {t("reset.toLogin")}
        </Link>
      </p>
    </AuthShell>
  );
}
