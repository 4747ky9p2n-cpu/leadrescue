import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, MailX } from "lucide-react";
import { ApiError, api, saveTokens } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { formatDateTime } from "../lib/format";
import { AuthShell } from "../components/AuthShell";
import { LoadingBlock, Spinner } from "../components/ui";

interface InviteInfo {
  kind: "organization" | "team";
  email: string;
  role: "owner" | "admin" | "employee";
  organizationName: string | null;
  expiresAt: string;
}

interface AcceptResponse {
  accessToken: string;
  refreshToken: string;
}

export function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const { t, locale } = useI18n();

  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setInvalid(false);
    setLoadError(null);
    api<InviteInfo>(`/auth/invites/${encodeURIComponent(token ?? "")}`, { skipAuthRefresh: true })
      .then((res) => {
        if (cancelled) return;
        setInfo(res.data);
        setOrganizationName(res.data.organizationName ?? "");
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "INVITE_INVALID") {
          setInvalid(true);
        } else {
          setLoadError(err instanceof Error ? err.message : t("common.errorTitle"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, t]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !info) return;
    setError(null);
    if (password.length < 8) {
      setError(t("invite.tooShort"));
      return;
    }
    setSubmitting(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const body: Record<string, unknown> = { name: name.trim(), password, locale };
      if (timezone) body.timezone = timezone;
      if (info.kind === "organization" && organizationName.trim().length >= 2) {
        body.organizationName = organizationName.trim();
      }
      const res = await api<AcceptResponse>(`/auth/invites/${encodeURIComponent(token ?? "")}/accept`, {
        method: "POST",
        body,
        skipAuthRefresh: true,
      });
      saveTokens({ accessToken: res.data.accessToken, refreshToken: res.data.refreshToken });
      // Full reload so the auth provider loads the fresh session from /auth/me.
      window.location.assign("/");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "INVITE_INVALID" || err.code === "INVITE_USED") {
          setInvalid(true);
        } else if (err.code === "EMAIL_TAKEN") {
          setError(t("invite.emailTaken"));
        } else {
          setError(err.message);
        }
      } else {
        setError(t("invite.error"));
      }
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AuthShell>
        <LoadingBlock />
      </AuthShell>
    );
  }

  if (invalid) {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-danger/10 text-danger">
            <MailX className="h-5 w-5" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{t("invite.invalidTitle")}</h1>
          <p className="text-sm leading-relaxed text-muted">{t("invite.invalidText")}</p>
          <Link to="/login" className="btn-secondary mt-2">
            {t("invite.toLogin")}
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (!info) {
    return (
      <AuthShell>
        <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
          {loadError ?? t("common.errorTitle")}
        </p>
        <Link to="/login" className="btn-secondary mt-4 w-full">
          {t("invite.toLogin")}
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight text-ink">{t("invite.title")}</h1>
      <p className="mt-1.5 text-sm text-muted">{t("invite.subtitle")}</p>

      <dl className="mt-5 grid gap-2 rounded-xl border border-line bg-bg/60 px-4 py-3 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="shrink-0 text-xs text-muted">{t("invite.email")}</dt>
          <dd className="truncate font-medium text-ink">{info.email}</dd>
        </div>
        {info.organizationName ? (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="shrink-0 text-xs text-muted">{t("invite.organization")}</dt>
            <dd className="truncate font-medium text-ink">{info.organizationName}</dd>
          </div>
        ) : null}
        <div className="flex items-baseline justify-between gap-3">
          <dt className="shrink-0 text-xs text-muted">{t("invite.role")}</dt>
          <dd className="font-medium text-ink">{t(`layout.role.${info.role}`)}</dd>
        </div>
      </dl>

      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="invite-name" className="label">
            {t("invite.name")}
          </label>
          <input
            id="invite-name"
            type="text"
            autoComplete="name"
            required
            minLength={2}
            className="input h-11"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        {info.kind === "organization" ? (
          <div>
            <label htmlFor="invite-org" className="label">
              {t("invite.organization")}
            </label>
            <input
              id="invite-org"
              type="text"
              autoComplete="organization"
              className="input h-11"
              placeholder={t("invite.organizationPlaceholder")}
              value={organizationName}
              onChange={(event) => setOrganizationName(event.target.value)}
            />
          </div>
        ) : null}

        <div>
          <label htmlFor="invite-password" className="label">
            {t("invite.password")}
          </label>
          <input
            id="invite-password"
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

        {error ? (
          <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}

        <button type="submit" className="btn-primary h-11 w-full" disabled={submitting || !name.trim() || !password}>
          {submitting ? (
            <>
              <Spinner />
              {t("invite.submitting")}
            </>
          ) : (
            <>
              {t("invite.submit")}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </>
          )}
        </button>
      </form>

      <p className="mt-5 text-center text-xs text-muted">
        {t("invite.expires", { date: formatDateTime(info.expiresAt, locale) })}
      </p>
    </AuthShell>
  );
}
