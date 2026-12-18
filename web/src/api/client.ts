export type ApiErrorKind =
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "too_large"
  | "validation"
  | "rate_limited"
  | "server_error"
  | "unavailable"
  | "network"
  | "timeout"
  | "invalid_response";

const statusErrors: Record<number, { kind: ApiErrorKind; message: string }> = {
  400: { kind: "invalid_request", message: "The request could not be accepted." },
  401: { kind: "unauthorized", message: "Your sign-in could not be verified." },
  403: { kind: "forbidden", message: "You do not have access to this area." },
  404: { kind: "not_found", message: "The requested information is unavailable." },
  409: { kind: "conflict", message: "The request conflicts with the current state." },
  413: { kind: "too_large", message: "The request is larger than the server allows." },
  422: { kind: "validation", message: "Review the information and try again." },
  429: { kind: "rate_limited", message: "Too many attempts. Wait before trying again." },
  500: { kind: "server_error", message: "The service encountered an error." },
  503: { kind: "unavailable", message: "The service is temporarily unavailable." },
};

const memoryToken = { value: null as string | null, generation: 0 };
let unauthorizedHandler: ((token: string) => void) | undefined;

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly validationMessages?: string[];

  constructor(
    kind: ApiErrorKind,
    message: string,
    options: { status?: number; retryAfterSeconds?: number; validationMessages?: string[] } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = options.status;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.validationMessages = options.validationMessages;
  }
}

export class StaleSessionError extends Error {
  constructor() {
    super("The response belongs to a session that is no longer active.");
    this.name = "StaleSessionError";
  }
}

export function setMemoryAccessToken(token: string | null): void {
  memoryToken.value = token;
  memoryToken.generation += 1;
}

export function getMemoryAccessToken(): string | null {
  return memoryToken.value;
}

export function getSessionGeneration(): number {
  return memoryToken.generation;
}

export function setUnauthorizedHandler(handler: ((token: string) => void) | undefined): void {
  unauthorizedHandler = handler;
}

export type ApiMethod = "GET" | "POST";

export type ApiRequestOptions = {
  method?: ApiMethod;
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  /** Fixed contract headers only; callers must not supply Authorization here. */
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  auth?: "current" | "none";
  accessToken?: string;
  handleUnauthorized?: boolean;
};

function safeApiUrl(path: string, query?: ApiRequestOptions["query"]): URL {
  if (!path.startsWith("/api/") || path.startsWith("//") || path.includes("\\")) {
    throw new ApiError("invalid_request", "API requests must use a same-origin /api path.");
  }
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) {
    throw new ApiError("invalid_request", "API requests must use a same-origin /api path.");
  }
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url;
}

function validationMessages(payload: unknown): string[] {
  if (!payload || typeof payload !== "object" || !("detail" in payload)) return [];
  const detail = payload.detail;
  if (!Array.isArray(detail)) return [];
  return detail.slice(0, 3).flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const value = item as { loc?: unknown; msg?: unknown };
    const message = typeof value.msg === "string" ? value.msg.slice(0, 180) : "Invalid value.";
    const location = Array.isArray(value.loc)
      ? value.loc.filter((part) => typeof part === "string" || typeof part === "number").join(" → ")
      : "";
    return [location ? `${location}: ${message}` : message];
  });
}

function safeServerMessage(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  if ("detail" in payload && typeof payload.detail === "string")
    return payload.detail.slice(0, 300);
  if ("error" in payload && payload.error && typeof payload.error === "object") {
    const error = payload.error;
    if ("message" in error && typeof error.message === "string") return error.message.slice(0, 300);
  }
  return undefined;
}

function retryAfter(response: Response): number | undefined {
  const value = response.headers.get("Retry-After");
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : undefined;
}

function normalizeError(response: Response, payload: unknown): ApiError {
  const definition = statusErrors[response.status] ?? {
    kind: "server_error" as const,
    message: "The request could not be completed.",
  };
  const details = validationMessages(payload);
  const safeMessage = response.status === 500 ? undefined : safeServerMessage(payload);
  return new ApiError(definition.kind, safeMessage ?? definition.message, {
    status: response.status,
    retryAfterSeconds: response.status === 429 ? retryAfter(response) : undefined,
    validationMessages: response.status === 422 ? details : undefined,
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError("invalid_response", "The service returned an invalid response.");
  }
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const url = safeApiUrl(path, options.query);
  const method = options.method ?? "GET";
  const token = options.accessToken ?? (options.auth === "none" ? null : memoryToken.value);
  const generation = memoryToken.generation;
  const timeoutController = options.timeoutMs ? new AbortController() : undefined;
  let timedOut = false;
  const timeout = options.timeoutMs
    ? window.setTimeout(() => {
        timedOut = true;
        timeoutController?.abort();
      }, options.timeoutMs)
    : undefined;
  const signal =
    options.signal && timeoutController
      ? AbortSignal.any([options.signal, timeoutController.signal])
      : (options.signal ?? timeoutController?.signal);
  const headers = new Headers({ Accept: "application/json" });
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (name.toLowerCase() !== "idempotency-key") {
      throw new ApiError("invalid_request", "This request header is not permitted.");
    }
    headers.set(name, value);
  }
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  try {
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal,
        credentials: "same-origin",
        redirect: "error",
      });
    } catch {
      if (timedOut) throw new ApiError("timeout", "The request took too long. Try again.");
      if (options.signal?.aborted)
        throw new DOMException("The request was cancelled.", "AbortError");
      throw new ApiError(
        "network",
        "Unable to reach the service. Check your connection and try again.",
      );
    }

    if (response.status === 401 && token && options.handleUnauthorized !== false) {
      unauthorizedHandler?.(token);
    }
    if (token && options.accessToken === undefined && generation !== memoryToken.generation) {
      throw new StaleSessionError();
    }

    if (response.status === 204) {
      if (!response.ok) throw normalizeError(response, undefined);
      return undefined as T;
    }
    const text = await response.text();
    if (token && options.accessToken === undefined && generation !== memoryToken.generation) {
      throw new StaleSessionError();
    }
    if (!response.ok) {
      let payload: unknown;
      try {
        payload = text.length ? (JSON.parse(text) as unknown) : undefined;
      } catch {
        payload = undefined;
      }
      throw normalizeError(response, payload);
    }
    if (!text.trim()) return undefined as T;
    return parseJson(text) as T;
  } finally {
    if (timeout !== undefined) window.clearTimeout(timeout);
  }
}

/** Public health routes are restricted to the same-origin, fixed allowlist. */
export async function publicStatusRequest<T>(
  path: "/health" | "/health/ready",
  signal?: AbortSignal,
): Promise<T> {
  if (path !== "/health" && path !== "/health/ready") {
    throw new ApiError("invalid_request", "Only public health status paths are permitted.");
  }
  const response = await fetch(new URL(path, window.location.origin), {
    headers: { Accept: "application/json" },
    credentials: "same-origin",
    redirect: "error",
    signal,
  });
  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    throw new ApiError("invalid_response", "The service returned an invalid status response.");
  }
  if (!response.ok)
    throw new ApiError(
      response.status === 503 ? "unavailable" : "server_error",
      response.status === 503
        ? "The application is reachable, but its database is not ready."
        : "Status is unavailable.",
      { status: response.status },
    );
  return payload as T;
}
