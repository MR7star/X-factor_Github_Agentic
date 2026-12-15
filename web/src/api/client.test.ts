import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  StaleSessionError,
  apiRequest,
  publicStatusRequest,
  getMemoryAccessToken,
  setMemoryAccessToken,
  setUnauthorizedHandler,
} from "@/api/client";

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

describe("central API client", () => {
  beforeEach(() => {
    setMemoryAccessToken(null);
    setUnauthorizedHandler(undefined);
    vi.stubGlobal("fetch", vi.fn());
  });

  it("limits public status requests to same-origin paths and sends no bearer token", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: "healthy" }));
    setMemoryAccessToken("private-token");
    await publicStatusRequest("/health");
    const [input, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(input)).toBe(`${window.location.origin}/health`);
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    await expect(publicStatusRequest("/api/v1/runtime" as "/health")).rejects.toMatchObject({
      kind: "invalid_request",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports database readiness 503 without treating it as unreachable", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ status: "unhealthy" }, 503));
    await expect(publicStatusRequest("/health/ready")).rejects.toMatchObject({
      kind: "unavailable",
      status: 503,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("sends typed JSON with a same-origin bearer token and query parameters", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));
    setMemoryAccessToken("memory-only-token");

    await expect(
      apiRequest<{ ok: boolean }>("/api/v1/resources/orders", {
        query: { limit: 10, include: true, omitted: undefined },
      }),
    ).resolves.toEqual({ ok: true });

    const [input, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(input)).toBe(
      `${window.location.origin}/api/v1/resources/orders?limit=10&include=true`,
    );
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer memory-only-token");
    expect(init).toMatchObject({ credentials: "same-origin", redirect: "error", method: "GET" });
  });

  it("serializes POST JSON once and returns empty 204 responses", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(
      apiRequest<void>("/api/v1/auth/logout", { method: "POST", body: undefined }),
    ).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });

    fetchMock.mockResolvedValueOnce(jsonResponse({ accepted: true }));
    await apiRequest("/api/v1/example", { method: "POST", body: { note: "hello" } });
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ note: "hello" }));
  });

  it("sends only the documented idempotency header for an execution attempt", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ accepted: true }));
    setMemoryAccessToken("customer-token");
    await apiRequest("/api/v1/executions", {
      method: "POST",
      body: { request: "An issue" },
      headers: { "Idempotency-Key": "safe-key-1234" },
    });
    const headers = new Headers(vi.mocked(fetch).mock.calls[0]?.[1]?.headers);
    expect(headers.get("Idempotency-Key")).toBe("safe-key-1234");
    expect(headers.get("Authorization")).toBe("Bearer customer-token");
    await expect(
      apiRequest("/api/v1/executions", { headers: { Authorization: "attacker-token" } }),
    ).rejects.toMatchObject({ kind: "invalid_request" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects external paths before fetch so bearer credentials cannot be forwarded", async () => {
    const fetchMock = vi.mocked(fetch);
    setMemoryAccessToken("do-not-forward");
    await expect(apiRequest("https://example.invalid/api/v1/private")).rejects.toMatchObject({
      kind: "invalid_request",
    });
    await expect(apiRequest("//example.invalid/api/v1/private")).rejects.toMatchObject({
      kind: "invalid_request",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getMemoryAccessToken()).toBe("do-not-forward");
  });

  it("normalizes validation errors without exposing submitted values", async () => {
    const submittedPassword = `test-${crypto.getRandomValues(new Uint32Array(3)).join("-")}`;
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse(
        {
          detail: [
            { loc: ["body", "email"], msg: "Field required", input: "private@example.com" },
            {
              loc: ["body", "password"],
              msg: "String should have at least 1 character",
              input: submittedPassword,
            },
          ],
        },
        422,
      ),
    );
    const error = await apiRequest("/api/v1/auth/login", {
      method: "POST",
      auth: "none",
      body: {},
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "validation", status: 422 });
    expect((error as ApiError).validationMessages).toHaveLength(2);
    expect((error as ApiError).message).not.toContain(submittedPassword);
  });

  it("distinguishes 401 and 403 without turning a failed login into global expiry", async () => {
    const onUnauthorized = vi.fn(() => setMemoryAccessToken(null));
    setUnauthorizedHandler(onUnauthorized);
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Invalid email or password." }, 401));
    await expect(
      apiRequest("/api/v1/auth/login", {
        method: "POST",
        auth: "none",
        body: { password: `test-${crypto.getRandomValues(new Uint32Array(3)).join("-")}` },
      }),
    ).rejects.toMatchObject({ kind: "unauthorized" });
    expect(onUnauthorized).not.toHaveBeenCalled();

    setMemoryAccessToken("active-token");
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Not authorized." }, 403));
    await expect(apiRequest("/api/v1/resources/orders")).rejects.toMatchObject({
      kind: "forbidden",
    });
    expect(onUnauthorized).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Authentication required." }, 401));
    await expect(apiRequest("/api/v1/resources/orders")).rejects.toBeInstanceOf(StaleSessionError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledWith("active-token");
  });

  it("captures safe rate-limit metadata and maps backend failures", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ detail: "Too many attempts." }, 429, { "Retry-After": "17" }),
    );
    await expect(
      apiRequest("/api/v1/auth/login", { method: "POST", auth: "none" }),
    ).rejects.toMatchObject({
      kind: "rate_limited",
      status: 429,
      retryAfterSeconds: 17,
      message: "Too many attempts.",
    });
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: "internal trace" }, 500));
    await expect(apiRequest("/api/v1/example")).rejects.toMatchObject({
      kind: "server_error",
      message: "The service encountered an error.",
    });
  });

  it.each([
    [400, "invalid_request"],
    [404, "not_found"],
    [409, "conflict"],
    [413, "too_large"],
    [503, "unavailable"],
  ] as const)("normalizes HTTP %s as %s", async (status, kind) => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: "Backend detail." }, status));
    await expect(apiRequest("/api/v1/example")).rejects.toMatchObject({ status, kind });
  });

  it("rejects malformed successful JSON without exposing the response body", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("private raw response", { status: 200 }));
    await expect(apiRequest("/api/v1/example")).rejects.toMatchObject({
      kind: "invalid_response",
      message: "The service returned an invalid response.",
    });
  });

  it("normalizes network errors and honors caller cancellation", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("socket details"));
    await expect(apiRequest("/api/v1/example")).rejects.toMatchObject({ kind: "network" });

    const controller = new AbortController();
    controller.abort();
    vi.mocked(fetch).mockRejectedValueOnce(new DOMException("aborted", "AbortError"));
    await expect(
      apiRequest("/api/v1/example", { signal: controller.signal }),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("does not accept a late authenticated response after a session replacement", async () => {
    let resolveResponse: ((response: Response) => void) | undefined;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveResponse = resolve;
        }),
    );
    setMemoryAccessToken("first-account-token");
    const pending = apiRequest("/api/v1/resources/orders");
    setMemoryAccessToken("second-account-token");
    resolveResponse?.(jsonResponse([{ owner: "first account" }]));
    await expect(pending).rejects.toBeInstanceOf(StaleSessionError);
  });

  it("aborts an endpoint-specific timed request", async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementationOnce(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const pending = apiRequest("/api/v1/auth/me", { timeoutMs: 25 });
    const assertion = expect(pending).rejects.toMatchObject({ kind: "timeout" });
    await vi.advanceTimersByTimeAsync(25);
    await assertion;
  });
});
