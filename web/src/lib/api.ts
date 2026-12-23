import type { ApiEnvelope } from "./types";

const TOKEN_KEY = "missedlead.auth";
export const AUTH_EXPIRED_EVENT = "missedlead:auth-expired";

interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, string[]>;

  constructor(status: number, code: string, message: string, details?: Record<string, string[]>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Some server errors have a fixed UI message in the user's selected language. */
function localizeError(code: string, message: string): string {
  if (code !== "TRIAL_EXPIRED") return message;
  let locale: string | null = null;
  try {
    locale = localStorage.getItem("missedlead.locale");
  } catch {
    locale = null;
  }
  return locale === "en"
    ? "Your free trial has ended. Choose a plan to continue."
    : "Deine kostenlose Testphase ist abgelaufen. Wähle einen Tarif, um weiterzuarbeiten.";
}

export function loadTokens(): StoredTokens | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredTokens;
    return parsed.accessToken && parsed.refreshToken ? parsed : null;
  } catch {
    return null;
  }
}

export function saveTokens(tokens: StoredTokens): void {
  localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
}

export function clearTokens(): void {
  localStorage.removeItem(TOKEN_KEY);
}

let refreshInFlight: Promise<boolean> | null = null;

async function refreshTokens(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const tokens = loadTokens();
  if (!tokens?.refreshToken) return false;

  refreshInFlight = (async () => {
    try {
      const res = await fetch("/api/v1/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: tokens.refreshToken }),
      });
      if (!res.ok) return false;
      const json = (await res.json()) as ApiEnvelope<{ accessToken: string; refreshToken: string }>;
      saveTokens({ accessToken: json.data.accessToken, refreshToken: json.data.refreshToken });
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  skipAuthRefresh?: boolean;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<ApiEnvelope<T>> {
  const run = async (): Promise<Response> => {
    const tokens = loadTokens();
    return fetch(`/api/v1${path}`, {
      method: options.method ?? "GET",
      headers: {
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(tokens?.accessToken ? { Authorization: `Bearer ${tokens.accessToken}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  };

  let res: Response;
  try {
    res = await run();
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError(0, "NETWORK_ERROR", "The server cannot be reached.");
  }

  if (res.status === 401 && !options.skipAuthRefresh) {
    const refreshed = await refreshTokens();
    if (refreshed) {
      res = await run();
    } else {
      clearTokens();
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    }
  }

  if (res.status === 204) {
    return { data: undefined as T };
  }

  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const err = (json as { error?: { code?: string; message?: string; details?: Record<string, string[]> } } | null)?.error;
    const code = err?.code ?? "REQUEST_FAILED";
    throw new ApiError(res.status, code, localizeError(code, err?.message ?? `Request failed (${res.status}).`), err?.details);
  }

  return json as ApiEnvelope<T>;
}
