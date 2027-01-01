const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");
const CSRF_COOKIE = "pb_csrf";

let activeWorkspaceId: string | null = null;

export function setActiveWorkspaceId(id: string | null) {
  activeWorkspaceId = id;
  try {
    if (id) window.sessionStorage.setItem("pb_workspace", id);
    else window.sessionStorage.removeItem("pb_workspace");
  } catch {
    // storage may be unavailable (private mode)
  }
}

export function getActiveWorkspaceId(): string | null {
  return activeWorkspaceId;
}

function readCookie(name: string): string | null {
  for (const part of document.cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

/** Call the Pulseboard API. Cookies carry the session; the CSRF header is added for unsafe methods. */
export async function api<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };

  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) headers["X-CSRF-Token"] = csrf;
  }
  if (activeWorkspaceId) headers["X-Workspace-Id"] = activeWorkspaceId;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method,
      headers,
      credentials: "include",
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      "Cannot reach the server. Check your connection and try again.",
    );
  }

  let payload: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const errorShape = (
      payload as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null
    )?.error;
    throw new ApiError(
      res.status,
      errorShape?.code ?? "ERROR",
      errorShape?.message ?? `Request failed (${res.status})`,
      errorShape?.details,
    );
  }

  return (payload as { data: T }).data;
}

/** Socket.IO origin. Empty string means same origin (Vite proxy in dev, Express in production). */
export function socketOrigin(): string | undefined {
  const url =
    import.meta.env.VITE_SOCKET_URL || import.meta.env.VITE_API_URL || "";
  return url ? url.replace(/\/+$/, "") : undefined;
}
