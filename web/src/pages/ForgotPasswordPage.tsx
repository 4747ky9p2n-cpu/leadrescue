import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, MailCheck } from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { AuthShell } from "../components/AuthShell";
import { Spinner } from "../components/ui";

interface ForgotResult {
  message: string;
}

export function ForgotPasswordPage() {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState(true);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api<ForgotResult>("/auth/password/forgot", {
        method: "POST",
        body: { email: email.trim() },
        skipAuthRefresh: true,
      });
      setEmailConfigured(res.meta?.emailConfigured !== false);
      setSent(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setError(t("forgot.throttled"));
      } else {
        setError(t("forgot.error"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      {sent ? (
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-success/10 text-success">
            <MailCheck className="h-5 w-5" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{t("forgot.sentTitle")}</h1>
          <p className="text-sm leading-relaxed text-muted">{t("forgot.sent")}</p>
          {!emailConfigured ? (
            <p className="w-full rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-xs leading-relaxed text-warning" role="note">
              {t("forgot.noEmail")}
            </p>
          ) : null}
          <Link to="/login" className="btn-secondary mt-2">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {t("forgot.back")}
          </Link>
        </div>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{t("forgot.title")}</h1>
          <p className="mt-1.5 text-sm text-muted">{t("forgot.subtitle")}</p>
          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="forgot-email" className="label">
                {t("login.email")}
              </label>
              <input
                id="forgot-email"
                type="email"
                autoComplete="email"
                required
                className="input h-11"
                placeholder="name@unternehmen.de"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            {error ? (
              <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
                {error}
              </p>
            ) : null}
            <button type="submit" className="btn-primary h-11 w-full" disabled={submitting || !email.trim()}>
              {submitting ? (
                <>
                  <Spinner />
                  {t("forgot.submitting")}
                </>
              ) : (
                <>
                  {t("forgot.submit")}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </>
              )}
            </button>
          </form>
          <p className="mt-6 text-center">
            <Link to="/login" className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              {t("forgot.back")}
            </Link>
          </p>
        </>
      )}
    </AuthShell>
  );
}
