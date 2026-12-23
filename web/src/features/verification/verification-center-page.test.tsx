import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import { InteractionProvider } from "@/features/interactions/interaction-provider";
import { useAuth } from "@/features/auth/auth-context";
import {
  executionVerificationQuery,
  recentExecutionsQuery,
} from "@/features/resolution/execution-queries";
import VerificationCenterPage from "./verification-center-page";
import { matchesVerification } from "./verification-filters";

vi.mock("@/api/client", async (load) => ({
  ...(await load<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));

const execution = "11111111-1111-4111-8111-111111111111";
const record = (status: string, attempt: number | null, suffix: string) => ({
  verification_id: `${suffix}2222222-2222-4222-8222-222222222222`,
  execution_id: execution,
  operation_id: "33333333-3333-4333-8333-333333333333",
  verification_type: "REPLACEMENT",
  status,
  reason_code: "<script>window.bad=true</script>",
  attempt_number: attempt,
  verified_at: "2026-12-15T10:00:00Z",
  evidence: [{ matching_rows: 0, amount_minor_units: 9007199254740992, raw_output: "private" }],
  policy_references: [],
});
const rows = [record("FAILED", 1, "1"), record("VERIFIED", 2, "2")];
const list = {
  items: [
    {
      execution_id: execution,
      customer_id: "44444444-4444-4444-8444-444444444444",
      status: "COMPLETED",
      request: "Example",
      created_at: null,
      updated_at: null,
      approval_id: null,
    },
  ],
  total: 1,
  limit: 10,
  offset: 0,
};
const api = vi.mocked(apiRequest);

function mount(
  path = "/verification",
  sessionId = "verification-session",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  vi.mocked(useAuth).mockReturnValue({
    state: { status: "authenticated", sessionId, account: { role: "CUSTOMER" } },
  } as ReturnType<typeof useAuth>);
  return {
    client,
    ...render(
      <MemoryRouter initialEntries={[path]}>
        <QueryClientProvider client={client}>
          <InteractionProvider>
            <VerificationCenterPage />
          </InteractionProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  };
}

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(async (path) =>
    path === "/api/v1/executions" ? list : { execution_id: execution, results: rows },
  );
});

describe("verification center", () => {
  it("reuses the authorized list and F7.3 verification cache within one session", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await client.fetchQuery(recentExecutionsQuery("verification-session"));
    await client.fetchQuery(executionVerificationQuery("verification-session", execution));
    expect(api).toHaveBeenCalledTimes(2);
    mount(`/verification?execution=${execution}`, "verification-session", client);
    await screen.findByText(/2 loaded attempt/);
    expect(api).toHaveBeenCalledTimes(2);
  });
  it("discovers executions without an N+1 verification read and fetches only on selection", async () => {
    mount();
    await screen.findByText("No execution selected");
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0]?.[0]).toBe("/api/v1/executions");
    fireEvent.click(screen.getAllByRole("button", { name: /Select execution/ })[0]!);
    await screen.findByText(/2 loaded attempt/);
    expect(api.mock.calls.map(([path]) => path)).toEqual([
      "/api/v1/executions",
      `/api/v1/verification/executions/${execution}`,
    ]);
    expect(screen.getByRole("list", { name: "Loaded verification outcomes" })).toHaveTextContent(
      "1 failed loaded attempts",
    );
    expect(screen.getByRole("list", { name: "Loaded verification outcomes" })).toHaveTextContent(
      "1 verified loaded attempts",
    );
    expect(screen.getByText(/Attempt 1/)).toBeVisible();
    expect(screen.getByText(/Attempt 2/)).toBeVisible();
  });

  it("filters loaded attempts without requests and safely renders recorded evidence", async () => {
    const { container } = mount(`/verification?execution=${execution}`);
    await screen.findByText(/2 loaded attempt/);
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "FAILED" } });
    expect(screen.getByText(/1 matching loaded attempts/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search loaded attempts"), {
      target: { value: "no-match" },
    });
    expect(screen.getByText("No matching loaded attempts")).toBeVisible();
    expect(api).toHaveBeenCalledTimes(2);
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).not.toContain("9007199254740992");
    expect(container.textContent).not.toContain("private");
  });

  it("distinguishes an ordinary verification failure from empty attempts", async () => {
    api.mockImplementation(async (path) =>
      path === "/api/v1/executions"
        ? list
        : Promise.reject(new ApiError("unavailable", "private", { status: 503 })),
    );
    mount(`/verification?execution=${execution}`);
    expect(await screen.findByText("Verification service unavailable")).toBeVisible();
    expect(screen.queryByText("private")).toBeNull();
    api.mockImplementation(async (path) =>
      path === "/api/v1/executions" ? list : { execution_id: execution, results: [] },
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh verification" }));
    expect(await screen.findByText("No verification records returned")).toBeVisible();
  });

  it("conceals and removes cached evidence after access is denied", async () => {
    let verificationRead = 0;
    api.mockImplementation(async (path) => {
      if (path === "/api/v1/executions") return list;
      verificationRead += 1;
      if (verificationRead === 1) return { execution_id: execution, results: rows };
      throw new ApiError("not_found", "private", { status: 404 });
    });
    const { client } = mount(`/verification?execution=${execution}`);
    await screen.findByText(/2 loaded attempt/);
    fireEvent.click(screen.getByRole("button", { name: "Refresh verification" }));
    expect(await screen.findByText("Verification unavailable")).toBeVisible();
    expect(screen.queryByText(/Attempt 2/)).toBeNull();
    await waitFor(() =>
      expect(
        client.getQueryData([
          "session",
          "verification-session",
          "executions",
          "verification",
          execution,
        ]),
      ).toBeUndefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Return to authorized discovery" }));
    expect(await screen.findByText("No execution selected")).toBeVisible();
    expect(screen.queryByText(/Attempt 2/)).toBeNull();
  });

  it("does not show prior account evidence after a session replacement", async () => {
    const view = mount(`/verification?execution=${execution}`, "first-session");
    await screen.findByText(/2 loaded attempt/);
    api.mockImplementation(async (path) => {
      if (path === "/api/v1/executions") return { ...list, items: [], total: 0 };
      throw new ApiError("not_found", "private", { status: 404 });
    });
    vi.mocked(useAuth).mockReturnValue({
      state: {
        status: "authenticated",
        sessionId: "second-session",
        account: { role: "CUSTOMER" },
      },
    } as ReturnType<typeof useAuth>);
    view.rerender(
      <MemoryRouter initialEntries={[`/verification?execution=${execution}`]}>
        <QueryClientProvider client={view.client}>
          <InteractionProvider>
            <VerificationCenterPage />
          </InteractionProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByText(/Attempt 2/)).toBeNull();
    expect(await screen.findByText("Verification unavailable")).toBeVisible();
    expect(
      view.client.getQueryData([
        "session",
        "second-session",
        "executions",
        "verification",
        execution,
      ]),
    ).toBeUndefined();
  });

  it("rejects invalid deep links before verification reads", async () => {
    mount("/verification?execution=not-an-id");
    expect(await screen.findByText("Invalid execution identifier")).toBeVisible();
    expect(api.mock.calls.map(([path]) => path)).toEqual(["/api/v1/executions"]);
  });

  it("treats unknown and missing attempt outcomes as recorded, not inferred", () => {
    expect(
      matchesVerification(
        {
          verification_id: "one",
          operation_id: null,
          verification_type: "READ_ONLY",
          status: "UNKNOWN",
          attempt_number: null,
          reason_code: null,
          verified_at: null,
          evidence: [],
          policy_references: [],
        },
        "one",
        "",
        "",
      ),
    ).toBe(true);
    expect(
      matchesVerification(
        {
          verification_id: "one",
          operation_id: null,
          verification_type: "READ_ONLY",
          status: "UNKNOWN",
          attempt_number: null,
          reason_code: null,
          verified_at: null,
          evidence: [],
          policy_references: [],
        },
        "",
        "VERIFIED",
        "",
      ),
    ).toBe(false);
  });
});
