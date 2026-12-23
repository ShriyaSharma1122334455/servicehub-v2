// ── Session handling for ServiceHub's own auth ────────────────────────────
//
// • The access token (15 min) lives only in this module's memory — never in
//   localStorage, where any injected script could read it.
// • The refresh token is an httpOnly cookie set by the API. The page can't
//   read it; the browser sends it automatically to /api/auth/* when we use
//   `credentials: "include"`.
// • On page load, `restoreSession()` uses that cookie to get a fresh access
//   token, so users stay logged in across reloads.
// • A timer refreshes the token a minute before it expires, and `authFetch`
//   refreshes and retries once if the API still answers TOKEN_EXPIRED.

// Where the API lives. Every page imports this one value.
// • VITE_API_BASE_URL set (even to "") → use it as is.
// • Not set, `npm run dev` → the local Docker API on port 3000.
// • Not set, production build → "" = same site: the host forwards /api/* to
//   the API, so the browser sees one origin and the login cookie is first-party.
export const API_BASE =
  import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? "http://localhost:3000" : "");

// A URL object for an API path, e.g. apiUrl("/api/services"), ready for
// `.searchParams.set(...)`. Use this instead of `new URL(`${API_BASE}…`)`:
// in production API_BASE is "" and `new URL("/api/services")` throws
// "Invalid URL" — a relative address needs a base. With the page's own
// origin as the base, relative and absolute API_BASE both work.
export function apiUrl(path: string): URL {
  return new URL(`${API_BASE}${path}`, window.location.origin);
}

export type AuthUser = {
  id: string;
  email: string;
  full_name: string;
  role: "customer" | "provider" | "admin";
  verification_status: string;
};

type TokenResponse = { accessToken: string; expiresIn: number };

let accessToken: string | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let refreshInFlight: Promise<boolean> | null = null;
const listeners = new Set<(loggedIn: boolean) => void>();

export const getAccessToken = (): string => accessToken ?? "";

/** Called with `false` when the session ends (logout, or refresh failed). */
export function onSessionChange(listener: (loggedIn: boolean) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setToken({ accessToken: token, expiresIn }: TokenResponse) {
  accessToken = token;
  if (refreshTimer) clearTimeout(refreshTimer);
  // Refresh one minute early (but never sooner than 10 s from now).
  const delayMs = Math.max(10, expiresIn - 60) * 1000;
  refreshTimer = setTimeout(() => { void refreshSession(); }, delayMs);
}

function clearToken() {
  accessToken = null;
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
}

async function postJson(path: string, body?: unknown, withAuth = false) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(withAuth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

/** First validation message from a 400 response, or the error text. */
function errorMessage(json: { error?: string; details?: { message: string }[] }, fallback: string) {
  return json?.details?.[0]?.message || json?.error || fallback;
}

/**
 * Gets a new access token using the refresh cookie. Concurrent callers share
 * one request, so the refresh token is never used twice at the same time
 * (the API would treat that as theft and end the session). Other open tabs
 * share the cookie but not this variable, so tabs take turns with a lock.
 */
export function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const send = () => postJson("/api/auth/refresh");
      const { ok, status, json } = navigator.locks
        ? await navigator.locks.request("servicehub-refresh", send)
        : await send();
      if (ok && json?.data?.accessToken) {
        setToken(json.data);
        return true;
      }
      // Only 401 means the login is over. When the API is busy (429) or
      // having trouble (5xx), stay logged in and try again later.
      if (status !== 401) return false;
      clearToken();
      listeners.forEach((l) => l(false));
      return false;
    } catch {
      return false;   // network error: keep the current state, try again later
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** On app start: is there still a valid session cookie? */
export const restoreSession = () => refreshSession();

export async function login(email: string, password: string) {
  const { ok, json } = await postJson("/api/auth/login", { email, password });
  if (!ok) return { success: false as const, message: errorMessage(json, "Login failed") };
  setToken(json.data);
  return { success: true as const, user: json.data.user as AuthUser };
}

export type RegisterInput = {
  email: string;
  password: string;
  full_name: string;
  phone?: string;
  role: "customer" | "provider";
  provider?: { business_name: string; description?: string; category_ids: number[] };
};

export async function register(input: RegisterInput) {
  const { ok, status, json } = await postJson("/api/auth/register", input);
  if (!ok) {
    const message = status === 409
      ? "This email is already registered. Please sign in instead."
      : errorMessage(json, "Registration failed");
    return { success: false as const, message };
  }
  setToken(json.data);
  return { success: true as const, user: json.data.user as AuthUser };
}

export async function logout() {
  try {
    await postJson("/api/auth/logout");
  } finally {
    clearToken();
    listeners.forEach((l) => l(false));
  }
}

/**
 * fetch() with the access token attached and cookies included. If the token
 * has expired, refreshes once and retries the request.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const withToken = (): RequestInit => ({
    ...init,
    credentials: "include",
    headers: {
      ...(init.headers ?? {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
  });

  let res = await fetch(input, withToken());
  if (res.status === 401 && accessToken) {
    const body = await res.clone().json().catch(() => ({}));
    if (body?.code === "TOKEN_EXPIRED" && (await refreshSession())) {
      res = await fetch(input, withToken());
    }
  }
  return res;
}
