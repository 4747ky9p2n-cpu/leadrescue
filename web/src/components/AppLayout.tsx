import { Suspense, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  BarChart3,
  Bell,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Info,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  MessageSquare,
  Phone,
  Settings,
  Users,
  UsersRound,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { Avatar, LoadingBlock } from "./ui";

interface NavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  soon?: boolean;
}

const NAV_GROUPS: { titleKey: string; items: NavItem[] }[] = [
  {
    titleKey: "nav.main",
    items: [
      { to: "/", labelKey: "nav.dashboard", icon: LayoutDashboard },
      { to: "/calls", labelKey: "nav.calls", icon: Phone },
      { to: "/leads", labelKey: "nav.leads", icon: Users },
      { to: "/messages", labelKey: "nav.messages", icon: MessageSquare },
      { to: "/requests", labelKey: "nav.requests", icon: Mail },
    ],
  },
  {
    titleKey: "nav.manage",
    items: [
      { to: "/automations", labelKey: "nav.automations", icon: Zap },
      { to: "/analytics", labelKey: "nav.analytics", icon: BarChart3 },
      { to: "/team", labelKey: "nav.team", icon: UsersRound },
    ],
  },
  {
    titleKey: "nav.account",
    items: [
      { to: "/settings", labelKey: "nav.settings", icon: Settings },
      { to: "/billing", labelKey: "nav.billing", icon: CreditCard },
    ],
  },
];

function pageTitleKey(pathname: string): string {
  if (pathname === "/") return "nav.dashboard";
  const first = pathname.split("/")[1] ?? "";
  const match = NAV_GROUPS.flatMap((group) => group.items).find((item) => item.to === `/${first}`);
  return match?.labelKey ?? "nav.dashboard";
}

function BrandMark({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-500 text-white shadow-[0_6px_16px_rgba(54,120,246,0.35)]">
        <Megaphone className="h-4.5 w-4.5" aria-hidden />
      </span>
      {!compact ? (
        <span className="text-[17px] font-semibold tracking-tight text-white">
          Missed<span className="text-brand-500">Lead</span>
        </span>
      ) : null}
    </div>
  );
}

export function AppLayout() {
  const { user, organization, unreadNotifications, newRequests, logout } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("missedlead.sidebar") === "collapsed");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    localStorage.setItem("missedlead.sidebar", collapsed ? "collapsed" : "expanded");
  }, [collapsed]);

  useEffect(() => {
    setMobileOpen(false);
    setAccountOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!accountOpen) return;
    const onClick = (event: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) setAccountOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  const sidebarWidth = collapsed ? "lg:w-[80px]" : "lg:w-[264px]";

  return (
    <div className="min-h-screen bg-bg">
      {/* Mobile overlay */}
      {mobileOpen ? (
        <button
          type="button"
          aria-label={t("layout.closeMenu")}
          className="fixed inset-0 z-30 bg-navy-950/50 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[264px] flex-col bg-navy-900 text-white transition-[width,transform] duration-200 ${sidebarWidth} ${
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        <div className={`flex h-16 items-center justify-between px-4 ${collapsed ? "lg:justify-center lg:px-2" : ""}`}>
          <BrandMark compact={collapsed} />
          <button
            type="button"
            className="rounded-lg p-1.5 text-white/70 hover:bg-navy-800 hover:text-white lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label={t("layout.closeMenu")}
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        {/* Workspace */}
        <div className={`mx-3 mb-2 rounded-xl bg-navy-800/80 p-3 ${collapsed ? "lg:px-2 lg:py-3" : ""}`}>
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-navy-700 text-xs font-semibold text-white">
              {(organization?.name ?? "?").slice(0, 1).toUpperCase()}
            </span>
            {!collapsed ? (
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-white">{organization?.name ?? "–"}</p>
                <p className="text-[11px] text-white/55">
                  {t(`layout.plan.${organization?.plan ?? "starter"}`)} · {t(`layout.role.${user?.role ?? "employee"}`)}
                </p>
              </div>
            ) : null}
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Hauptnavigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.titleKey} className="mb-4">
              {!collapsed ? (
                <p className="px-3 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-white/40">
                  {t(group.titleKey)}
                </p>
              ) : (
                <div className="mx-auto my-2 h-px w-6 bg-white/10 lg:block" />
              )}
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.to === "/"}
                        title={collapsed ? t(item.labelKey) : undefined}
                        className={({ isActive }) =>
                          `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${
                            isActive
                              ? "bg-brand-500 font-medium text-white shadow-[0_6px_16px_rgba(54,120,246,0.25)]"
                              : "text-white/70 hover:bg-navy-800 hover:text-white"
                          } ${collapsed ? "lg:justify-center lg:px-2" : ""}`
                        }
                      >
                        <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
                        {!collapsed ? (
                          <>
                            <span className="flex-1 truncate">{t(item.labelKey)}</span>
                            {item.soon ? (
                              <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-white/60">
                                {t("nav.soon")}
                              </span>
                            ) : null}
                            {item.to === "/requests" && newRequests > 0 ? (
                              <span
                                className="flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-[10px] font-semibold text-white"
                                title={t("nav.newRequests")}
                              >
                                {newRequests > 99 ? "99+" : newRequests}
                              </span>
                            ) : null}
                          </>
                        ) : item.to === "/requests" && newRequests > 0 ? (
                          <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger" title={t("nav.newRequests")} />
                        ) : null}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* User footer */}
        <div className={`border-t border-white/10 p-3 ${collapsed ? "lg:px-2" : ""}`}>
          <div className="flex items-center gap-2.5">
            <Avatar name={user?.name} />
            {!collapsed ? (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">{user?.name}</p>
                <p className="truncate text-[11px] text-white/55">{t(`layout.role.${user?.role ?? "employee"}`)}</p>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => void handleLogout()}
              title={t("layout.logout")}
              aria-label={t("layout.logout")}
              className={`rounded-lg p-2 text-white/60 hover:bg-navy-800 hover:text-white ${collapsed ? "hidden lg:inline-flex" : ""}`}
            >
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </div>
          {!collapsed ? (
            <div className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-1 text-[10px] text-white/40">
              <Link to="/impressum" className="hover:text-white/80">{t("legal.impressum")}</Link>
              <Link to="/datenschutz" className="hover:text-white/80">{t("legal.datenschutz")}</Link>
              <Link to="/agb" className="hover:text-white/80">{t("legal.agb")}</Link>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className="mt-2 hidden w-full items-center justify-center gap-2 rounded-lg py-1.5 text-xs text-white/50 hover:bg-navy-800 hover:text-white lg:flex"
            aria-label={collapsed ? t("layout.expand") : t("layout.collapse")}
            title={collapsed ? t("layout.expand") : t("layout.collapse")}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" aria-hidden /> : <ChevronLeft className="h-4 w-4" aria-hidden />}
            {!collapsed ? <span>{t("layout.collapse")}</span> : null}
          </button>
        </div>
      </aside>

      {/* Main column */}
      <div className={`flex min-h-screen flex-col transition-[padding] duration-200 ${collapsed ? "lg:pl-[80px]" : "lg:pl-[264px]"}`}>
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-line bg-white/85 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-lg p-2 text-ink hover:bg-bg lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label={t("layout.menu")}
            >
              <Menu className="h-5 w-5" aria-hidden />
            </button>
            <p className="text-sm font-medium text-ink">{t(pageTitleKey(location.pathname))}</p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3">
            {organization?.mode === "demo" ? (
              <span className="chip bg-warning/10 text-warning">
                <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                <span className="hidden sm:inline">{t("common.demoBadge")}</span>
                <span className="sm:hidden">{t("common.demoShort")}</span>
              </span>
            ) : null}

            <button
              type="button"
              className="relative rounded-lg p-2 text-muted hover:bg-bg hover:text-ink"
              aria-label={t("layout.notifications")}
              title={t("layout.notifications")}
              onClick={() => navigate("/leads")}
            >
              <Bell className="h-[18px] w-[18px]" aria-hidden />
              {unreadNotifications > 0 ? (
                <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">
                  {unreadNotifications > 99 ? "99+" : unreadNotifications}
                </span>
              ) : null}
            </button>

            <div className="relative" ref={accountRef}>
              <button
                type="button"
                className="flex items-center gap-2 rounded-xl p-1 pr-2 hover:bg-bg"
                onClick={() => setAccountOpen((value) => !value)}
                aria-haspopup="menu"
                aria-expanded={accountOpen}
                aria-label={t("layout.account")}
              >
                <Avatar name={user?.name} size="sm" />
                <span className="hidden text-sm font-medium text-ink md:inline">{user?.name}</span>
              </button>

              {accountOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-72 rounded-2xl border border-line bg-white p-2 shadow-pop"
                >
                  <div className="border-b border-line px-3 pb-3 pt-2">
                    <p className="text-sm font-semibold text-ink">{user?.name}</p>
                    <p className="truncate text-xs text-muted">{user?.email}</p>
                    <p className="mt-1 text-xs text-muted">
                      {organization?.name} · {t(`layout.role.${user?.role ?? "employee"}`)}
                    </p>
                  </div>
                  <div className="px-3 pb-2 pt-3">
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{t("layout.language")}</p>
                    <div className="flex rounded-lg bg-bg p-0.5">
                      {(["de", "en"] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => setLocale(option)}
                          className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition ${
                            locale === option ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"
                          }`}
                        >
                          {t(`layout.language.${option}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleLogout()}
                    className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-danger hover:bg-danger/5"
                  >
                    <LogOut className="h-4 w-4" aria-hidden />
                    {t("layout.logout")}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {organization?.readOnly ? (
            <p className="mb-4 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-2.5 text-xs leading-relaxed text-warning" role="note">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {t("layout.readOnlyDemo")}
            </p>
          ) : null}
          {organization?.billingRequired ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-2.5 text-xs leading-relaxed text-warning" role="alert">
              <span className="flex items-start gap-2">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                {t("layout.trialExpired")}
              </span>
              <Link to="/billing" className="btn-primary px-3 py-1.5 text-xs">
                {t("layout.choosePlan")}
              </Link>
            </div>
          ) : null}
          <Suspense fallback={<LoadingBlock />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
