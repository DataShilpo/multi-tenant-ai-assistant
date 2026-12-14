/** Where the API lives. Always "/api" on the same origin: Next forwards it in development, Nginx in production. */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "/api").replace(/\/$/, "");

const TOKEN_KEY = "mtai.token";

export const tokenStore = {
  get: (): string | null => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (t: string) => {
    try {
      localStorage.setItem(TOKEN_KEY, t);
    } catch {
      /* private mode: the session lasts until the tab closes only if storage works */
    }
  },
  clear: () => {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* ignore */
    }
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, any>,
  ) {
    super(message);
  }
}

/** Called when the API says the session is no longer valid. Set by the auth provider. */
export let onUnauthorized: () => void = () => undefined;
export const setOnUnauthorized = (fn: () => void) => {
  onUnauthorized = fn;
};

export async function parseError(res: Response): Promise<ApiError> {
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  const e = body?.error;
  return new ApiError(res.status, e?.code ?? "error", e?.message ?? `Request failed (${res.status})`, e?.details);
}

/** `timeoutMs` gives up on a request the server never answers (for example the API is up but its database is down). */
export async function api<T = any>(path: string, init: { method?: string; body?: unknown; form?: FormData; timeoutMs?: number } = {}): Promise<T> {
  const token = tokenStore.get();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (init.form) body = init.form;
  else if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  let res: Response;
  const controller = new AbortController();
  const timer = init.timeoutMs ? setTimeout(() => controller.abort(), init.timeoutMs) : undefined;
  try {
    res = await fetch(API_URL + path, { method: init.method ?? "GET", headers, body, signal: controller.signal });
  } catch {
    throw controller.signal.aborted
      ? new ApiError(0, "timeout", "The server did not answer. Check that the API is running and that Postgres and Redis are up.")
      : new ApiError(0, "network", "Cannot reach the server. Check that the API is running.");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 && token) onUnauthorized();
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return res.json();
}
