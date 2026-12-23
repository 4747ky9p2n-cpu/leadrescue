import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, CheckCircle2, Eye, EyeOff, Megaphone, PhoneMissed, MessageSquareText, ListChecks } from "lucide-react";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { ApiError } from "../lib/api";
import { Spinner } from "../components/ui";
import { LegalLinks } from "../components/LegalLinks";

const DEMO_EMAIL = "owner@demo.missedlead.de";
const DEMO_PASSWORD = "Demo1234!";

export function LoginPage() {
  const { status, login } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = (location.state as { from?: string } | null)?.from ?? "/";

  useEffect(() => {
    if (status === "authenticated") navigate(from, { replace: true });
  }, [status, from, navigate]);

  if (status === "authenticated") return <Navigate to={from} replace />;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 400)) {
        setError(t("login.error"));
      } else {
        setError(err instanceof Error ? err.message : t("login.error"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = () => {
    setEmail(DEMO_EMAIL);
    setPassword(DEMO_PASSWORD);
    setError(null);
  };

  return (
    <div className="flex min-h-screen bg-bg">
      {/* Brand panel */}
      <div className="relative hidden w-[46%] flex-col justify-between overflow-hidden bg-navy-900 p-12 text-white lg:flex">
        <div
          className="pointer-events-none absolute -right-40 -top-40 h-[480px] w-[480px] rounded-full opacity-60"
          style={{ background: "radial-gradient(circle, rgba(54,120,246,0.35) 0%, rgba(54,120,246,0) 70%)" }}
          aria-hidden
        />
        <div
          className="pointer-events-none absolute -bottom-52 -left-24 h-[420px] w-[420px] rounded-full opacity-50"
          style={{ background: "radial-gradient(circle, rgba(22,163,106,0.22) 0%, rgba(22,163,106,0) 70%)" }}
          aria-hidden
        />

        <div className="relative flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500 text-white shadow-[0_8px_24px_rgba(54,120,246,0.4)]">
            <Megaphone className="h-5 w-5" aria-hidden />
          </span>
          <span className="text-xl font-semibold tracking-tight">
            Missed<span className="text-brand-500">Lead</span>
          </span>
        </div>

        <div className="relative max-w-lg">
          <h1 className="text-[34px] font-semibold leading-tight tracking-tight">{t("login.heroTitle")}</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-white/70">{t("login.heroText")}</p>

          <ul className="mt-9 space-y-4">
            {[
              { icon: PhoneMissed, text: t("login.point1") },
              { icon: MessageSquareText, text: t("login.point2") },
              { icon: ListChecks, text: t("login.point3") },
            ].map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-sm text-white/85">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.07] text-brand-500 ring-1 ring-white/10">
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-white/40">© {new Date().getFullYear()} MissedLead</p>
      </div>

      {/* Form panel */}
      <div className="flex flex-1 flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-500 text-white">
              <Megaphone className="h-4 w-4" aria-hidden />
            </span>
            <span className="text-lg font-semibold tracking-tight text-ink">
              Missed<span className="text-brand-500">Lead</span>
            </span>
          </div>
          <div className="ml-auto flex rounded-lg border border-line bg-white p-0.5 text-xs font-medium">
            {(["de", "en"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setLocale(option)}
                className={`rounded-md px-2.5 py-1.5 transition ${
                  locale === option ? "bg-navy-900 text-white" : "text-muted hover:text-ink"
                }`}
              >
                {option.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-[400px]">
            <h2 className="text-2xl font-semibold tracking-tight text-ink">{t("login.title")}</h2>
            <p className="mt-1.5 text-sm text-muted">{t("login.subtitle")}</p>

            <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
              <div>
                <label htmlFor="email" className="label">
                  {t("login.email")}
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  className="input h-11"
                  placeholder="name@unternehmen.de"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="password" className="label">
                    {t("login.password")}
                  </label>
                  <Link to="/forgot-password" className="mb-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700">
                    {t("login.forgot")}
                  </Link>
                </div>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    className="input h-11 pr-11"
                    placeholder="••••••••"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-2 text-muted hover:bg-bg hover:text-ink"
                    aria-label={showPassword ? "Passwort verbergen" : "Passwort anzeigen"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                  </button>
                </div>
              </div>

              {error ? (
                <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
                  {error}
                </p>
              ) : null}

              <button type="submit" className="btn-primary h-11 w-full" disabled={submitting || !email || !password}>
                {submitting ? (
                  <>
                    <Spinner />
                    {t("login.submitting")}
                  </>
                ) : (
                  <>
                    {t("login.submit")}
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </>
                )}
              </button>
            </form>

            <p className="mt-5 text-center text-xs leading-relaxed text-muted">{t("login.inviteNote")}</p>

            <div className="mt-6 rounded-2xl border border-line bg-white p-4 shadow-card">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success">
                  <CheckCircle2 className="h-4 w-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{t("login.demoTitle")}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("login.demoText")}</p>
                  <p className="mt-2 truncate font-mono text-xs text-ink">
                    {DEMO_EMAIL} · {DEMO_PASSWORD}
                  </p>
                  <button type="button" onClick={fillDemo} className="mt-2.5 text-xs font-semibold text-brand-600 hover:text-brand-700">
                    {t("login.demoFill")}
                  </button>
                </div>
              </div>
            </div>

            <p className="mt-6 text-center text-xs text-muted">{t("login.footerNote")}</p>
            <LegalLinks className="mt-4" />
          </div>
        </div>
      </div>
    </div>
  );
}
