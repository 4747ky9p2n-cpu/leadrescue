import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, AUTH_EXPIRED_EVENT, clearTokens, loadTokens, saveTokens } from "./api";
import type { AuthFeatures, Organization, User } from "./types";

interface MeResponse {
  user: User;
  organization: Organization;
  unreadNotifications: number;
  newRequests?: number;
  features?: AuthFeatures;
}

const DEFAULT_FEATURES: AuthFeatures = { ai: false, billing: false, email: false, telephony: false };

interface LoginResponse extends MeResponse {
  accessToken: string;
  refreshToken: string;
}

type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  organization: Organization | null;
  unreadNotifications: number;
  newRequests: number;
  features: AuthFeatures;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUnread: () => Promise<void>;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() => (loadTokens() ? "loading" : "anonymous"));
  const [user, setUser] = useState<User | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [newRequests, setNewRequests] = useState(0);
  const [features, setFeatures] = useState<AuthFeatures>(DEFAULT_FEATURES);

  const applyMe = useCallback((me: MeResponse) => {
    setUser(me.user);
    setOrganization(me.organization);
    setUnreadNotifications(me.unreadNotifications ?? 0);
    setNewRequests(me.newRequests ?? 0);
    if (me.features) setFeatures(me.features);
    setStatus("authenticated");
  }, []);

  const reset = useCallback(() => {
    clearTokens();
    setUser(null);
    setOrganization(null);
    setUnreadNotifications(0);
    setNewRequests(0);
    setFeatures(DEFAULT_FEATURES);
    setStatus("anonymous");
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!loadTokens()) {
      setStatus("anonymous");
      return;
    }
    api<MeResponse>("/auth/me")
      .then((res) => {
        if (!cancelled) applyMe(res.data);
      })
      .catch(() => {
        if (!cancelled) reset();
      });
    return () => {
      cancelled = true;
    };
  }, [applyMe, reset]);

  useEffect(() => {
    const onExpired = () => reset();
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, [reset]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api<LoginResponse>("/auth/login", {
        method: "POST",
        body: { email, password },
        skipAuthRefresh: true,
      });
      saveTokens({ accessToken: res.data.accessToken, refreshToken: res.data.refreshToken });
      applyMe(res.data);
      // The login response has no feature flags; /auth/me fills them.
      try {
        const me = await api<MeResponse>("/auth/me");
        applyMe(me.data);
      } catch {
        // Keep logged in even if the second call fails.
      }
    },
    [applyMe],
  );

  const logout = useCallback(async () => {
    const tokens = loadTokens();
    try {
      if (tokens?.refreshToken) {
        await api("/auth/logout", { method: "POST", body: { refreshToken: tokens.refreshToken }, skipAuthRefresh: true });
      }
    } catch {
      // The session ends locally even when the server is unreachable.
    }
    reset();
  }, [reset]);

  const refreshUnread = useCallback(async () => {
    try {
      const res = await api<MeResponse>("/auth/me");
      setUnreadNotifications(res.data.unreadNotifications ?? 0);
      setNewRequests(res.data.newRequests ?? 0);
    } catch {
      // Non-critical; keep the previous number.
    }
  }, []);

  const refreshMe = useCallback(async () => {
    const res = await api<MeResponse>("/auth/me");
    applyMe(res.data);
  }, [applyMe]);

  // Refresh the profile automatically when the free trial ends so the banner appears without a reload.
  useEffect(() => {
    if (status !== "authenticated" || !organization?.trialEndsAt || organization.billingRequired) return;
    if (organization.subscriptionStatus === "active" || organization.subscriptionStatus === "past_due") return;
    const remaining = new Date(organization.trialEndsAt).getTime() - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => {
      void refreshMe().catch(() => {});
    }, remaining + 1500);
    return () => window.clearTimeout(timer);
  }, [status, organization?.trialEndsAt, organization?.billingRequired, organization?.subscriptionStatus, refreshMe]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, organization, unreadNotifications, newRequests, features, login, logout, refreshUnread, refreshMe }),
    [status, user, organization, unreadNotifications, newRequests, features, login, logout, refreshUnread, refreshMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
