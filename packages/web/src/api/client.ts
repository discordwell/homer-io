import { authResponseSchema } from '@homer-io/shared';
import { useAuthStore } from '../stores/auth.js';

export class BillingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BillingError';
  }
}

/** The server answered, and the answer is no. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The request got no answer: no net, or a net that lets nothing through. */
export class NoNetError extends Error {
  constructor() {
    super('No connection. Please try again.');
    this.name = 'NoNetError';
  }
}

const API_BASE = import.meta.env.VITE_API_URL || '/api';

async function reach(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new NoNetError();
  }
}

/**
 * Module-level mutex for refresh requests. Multiple concurrent 401s must
 * share a single refresh attempt rather than each firing their own. The
 * promise resolves to the fresh access token on success or `null` when the
 * session is over (which means the user has been logged out). It rejects when
 * nobody could say so: a phone without a net, or a server in trouble, must
 * never sign a driver out.
 */
let pendingRefresh: Promise<string | null> | null = null;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function performRefresh(refreshToken: string): Promise<string | null> {
  const { setAuth, logout } = useAuthStore.getState();
  const res = await reach('/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 408 || res.status === 429 || res.status >= 500) {
    throw new ApiError('The server is busy. Please try again.', res.status);
  }
  const body = await res.text().catch(() => { throw new NoNetError(); });
  const parsed = authResponseSchema.safeParse(res.ok ? parseJson(body) : null);
  if (!parsed.success) {
    logout();
    return null;
  }
  setAuth(parsed.data);
  return parsed.data.accessToken;
}

function refreshAccessToken(refreshToken: string): Promise<string | null> {
  if (!pendingRefresh) {
    pendingRefresh = performRefresh(refreshToken).finally(() => {
      pendingRefresh = null;
    });
  }
  return pendingRefresh;
}

/** The answer of the server when it is a good one. Signs in again once when the session has run out. */
async function respond(
  path: string,
  options: RequestInit = {},
  // Internal guard: once true, a 401 response will NOT trigger another
  // refresh attempt for this request. Prevents infinite refresh loops.
  alreadyRetried = false,
): Promise<Response> {
  const { accessToken } = useAuthStore.getState();

  const headers: Record<string, string> = {
    // Announcing JSON and sending nothing is a bad request to the server.
    ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers as Record<string, string>,
  };

  if (accessToken) {
    headers['Authorization'] = `Bearer ${accessToken}`;
  }

  const res = await reach(path, { ...options, headers });

  if (res.status === 401) {
    if (alreadyRetried) {
      // Refreshed token still got 401 — do not refresh again, bail out.
      useAuthStore.getState().logout();
      throw new ApiError('Unauthorized', 401);
    }
    const { refreshToken } = useAuthStore.getState();
    if (!refreshToken) {
      throw new ApiError('Unauthorized', 401);
    }
    const newAccessToken = await refreshAccessToken(refreshToken);
    if (!newAccessToken) {
      // performRefresh already logged out the user
      throw new ApiError('Unauthorized', 401);
    }
    // Retry the original request exactly once with the fresh token.
    return respond(path, options, true);
  }

  if (res.status === 402) {
    const body = await res.json().catch(() => ({}));
    window.dispatchEvent(new CustomEvent('homer:billing-blocked', { detail: body }));
    throw new BillingError(body.message || 'Subscription required');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiError(err.message || err.error || res.statusText, res.status);
  }
  return res;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await respond(path, options);
  if (res.status === 204) return undefined as T;
  return res.json();
}

/** Asks for a stream of events and hands each over when it comes. */
async function listen<T>(path: string, body: unknown, onEvent: (event: T) => void, signal?: AbortSignal): Promise<void> {
  const res = await respond(path, { method: 'POST', body: JSON.stringify(body), signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw signal?.aborted ? new DOMException('Stopped', 'AbortError') : new NoNetError(); });
    if (done) return;
    text += value;
    const lines = text.split('\n');
    text = lines.pop()!;
    for (const line of lines) if (line.startsWith('data: ')) onEvent(JSON.parse(line.slice(6)) as T);
  }
}

export const api = {
  get: <T>(path: string, options?: RequestInit) => request<T>(path, options),
  post: <T>(path: string, body?: unknown, options?: RequestInit) =>
    request<T>(path, { ...options, method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  // The browser says what it is, with the boundary between the parts.
  upload: <T>(path: string, formData: FormData) => request<T>(path, { method: 'POST', body: formData }),
  listen,
};
