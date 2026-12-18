import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest, setMemoryAccessToken } from "@/api/client";
import type { ExecutionView } from "@/api/generated";
import { useAuth } from "@/features/auth/auth-context";
import { commandsFor } from "@/features/interactions/command-registry";
import { approvalDestination } from "@/components/layout/navigation";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getApproval, parseCustomerApproval, parseDecision } from "./approval-api";
import ApprovalDetailPage from "./approval-detail-page";
import ApprovalQueuePage from "./approval-queue-page";
import { approvalDetailQuery, approvalQueueQuery, customerApprovalQuery } from "./approval-queries";
import { CustomerApprovalPanel } from "./customer-approval-panel";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));
vi.mock("@/features/interactions/interaction-provider", () => ({
  useInteractions: () => ({ notifyForSession: notify }),
}));

const approvalId = "11111111-1111-4111-8111-111111111111";
const executionId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const actorId = "44444444-4444-4444-8444-444444444444";
const expires = "2099-01-01T00:00:00Z";
const path = `/api/v1/approvals/${approvalId}`;
const executionPath = `/api/v1/executions/${executionId}`;
const row = {
  approval_id: approvalId,
  execution_id: executionId,
  customer_id: customerId,
  operation: "process_refund",
  payload: { operation: "process_refund", resource_id: actorId, amount: "92233720368547758.07" },
  status: "PENDING",
  created_at: "2026-01-01T00:00:00Z",
  expires_at: expires,
  decision_at: null,
  decision_reason: null,
  approver_id: null as string | null,
  policy_evidence_references: [],
};
const execution: ExecutionView = {
  execution_id: executionId,
  customer_id: customerId,
  status: "PAUSED_FOR_APPROVAL",
  request: "Review my order",
  current_step: "await_approval",
  iterations: 1,
  tool_calls: 1,
  created_at: row.created_at,
  updated_at: row.created_at,
  approval_id: approvalId,
};
let session: string;
const api = vi.mocked(apiRequest);
const writes = () => api.mock.calls.filter(([, options]) => options?.method === "POST");
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const failure = (kind: ConstructorParameters<typeof ApiError>[0], status?: number) =>
  new ApiError(kind, "Private fixture error", { status });

function mount(node: React.ReactNode, pathname = "/") {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={cache}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[pathname]}>
          <Routes>
            <Route path="/approvals/:approvalId" element={node} />
            <Route path="/" element={node} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { cache, ...view };
}

function detail() {
  return mount(<ApprovalDetailPage />, `/approvals/${approvalId}`);
}

function customer() {
  return mount(
    <CustomerApprovalPanel
      execution={execution}
      sessionId={session}
      customerId={customerId}
      trace={null}
      onAccessLost={vi.fn()}
    />,
  );
}

async function review(action: "approval" | "rejection" = "approval") {
  await screen.findByText(row.payload.amount, { exact: true });
  click(`Review ${action}`);
  return screen.findByRole("dialog", { name: `Confirm ${action}` });
}

beforeEach(() => {
  api.mockReset();
  notify.mockReset();
  session = crypto.randomUUID();
  setMemoryAccessToken(session);
  vi.mocked(useAuth).mockReturnValue({
    state: {
      status: "authenticated",
      sessionId: session,
      account: { id: actorId, role: "APPROVER" },
    },
  } as ReturnType<typeof useAuth>);
});

describe("approval queue and contract", () => {
  it("rejects malformed customer and decision responses before any state transition", () => {
    expect(() =>
      parseCustomerApproval({ approval_id: "wrong", status: "APPROVED", expires_at: expires }),
    ).toThrow(ApiError);
    expect(() =>
      parseCustomerApproval({ approval_id: approvalId, status: "APPROVED", expires_at: "bad" }),
    ).toThrow(ApiError);
    expect(() =>
      parseDecision({
        ...row,
        trusted_approver_id: actorId,
        policy_evidence_refs: [],
        consumed_at: "bad",
        consumption_reference: null,
      }),
    ).toThrow(ApiError);
    expect(writes()).toHaveLength(0);
  });
  it("filters only loaded rows and keeps the amount exact", async () => {
    api.mockResolvedValue([row]);
    mount(<ApprovalQueuePage />);
    expect(await screen.findByText(/1 displayed · 1 loaded/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search loaded approvals"), {
      target: { value: executionId },
    });
    expect(screen.getByText(/1 displayed · 1 loaded/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Operation", { exact: true }), {
      target: { value: "process_replacement" },
    });
    expect(screen.getByText("No matching loaded approvals")).toBeVisible();
    click("Reset");
    expect(screen.getByText(/1 displayed · 1 loaded/)).toBeVisible();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("evicts denied queue data and distinguishes a true empty response", async () => {
    api.mockResolvedValueOnce([]).mockRejectedValue(failure("forbidden", 403));
    const { cache } = mount(<ApprovalQueuePage />);
    expect(await screen.findByText("No actionable approvals")).toBeVisible();
    click("Refresh queue");
    expect(await screen.findByText(/not authorized to inspect/)).toBeVisible();
    await waitFor(() =>
      expect(cache.getQueryData(approvalQueueQuery(session).queryKey)).toBeUndefined(),
    );
  });

  it.each(["0.01", "0.10", "0.20", "19.99", "92233720368547758.07"])(
    "preserves exact amount %s",
    async (amount) => {
      api.mockResolvedValue({ ...row, payload: { ...row.payload, amount } });
      expect((await getApproval(approvalId)).payload).toMatchObject({ amount });
    },
  );

  it("rejects numeric money, mismatched identities and mismatched operation types", async () => {
    api
      .mockResolvedValueOnce({ ...row, payload: { ...row.payload, amount: 0.1 } })
      .mockResolvedValueOnce({ ...row, approval_id: executionId })
      .mockResolvedValueOnce({ ...row, operation: "process_replacement" });
    for (let i = 0; i < 3; i++)
      await expect(getApproval(approvalId)).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("adds only operator navigation and keeps the palette read-only", () => {
    expect(approvalDestination("CUSTOMER")).toBeUndefined();
    for (const role of ["ADMIN", "APPROVER"] as const) {
      expect(approvalDestination(role)?.route).toBe("/approvals");
      const commands = commandsFor(role, true);
      expect(commands.filter((item) => item.destination === "/approvals")).toHaveLength(1);
      expect(commands.some((item) => /approve |reject |resume |cancel /i.test(item.label))).toBe(
        false,
      );
    }
  });
});

describe("operator decision", () => {
  it("confirms exact payload, rejects oversized reasons and posts at most once", async () => {
    let recorded = row;
    api.mockImplementation(async (_url, options) => {
      if (options?.method === "POST") {
        recorded = { ...row, status: "APPROVED", approver_id: actorId };
        return {
          ...recorded,
          trusted_approver_id: actorId,
          policy_evidence_refs: [],
          consumed_at: null,
          consumption_reference: null,
        } as never;
      }
      return recorded as never;
    });
    detail();
    const dialog = await review();
    expect(within(dialog).getByText(row.payload.amount)).toBeVisible();
    const reason = within(dialog).getByLabelText("Decision reason (optional)");
    fireEvent.change(reason, { target: { value: "x".repeat(1001) } });
    expect(button(/Confirm .* approval/)).toBeDisabled();
    fireEvent.change(reason, { target: { value: "🙂".repeat(1000) } });
    expect(button(/Confirm .* approval/)).toBeEnabled();
    fireEvent.change(reason, { target: { value: "  Reviewed.  " } });
    const confirm = button(/Confirm .* approval/);
    act(() => {
      confirm.click();
      confirm.click();
    });
    await screen.findByText(/Approval recorded. The customer can separately resume/);
    expect(writes()).toEqual([
      [`${path}/approve`, { method: "POST", timeoutMs: 30_000, body: { reason: "Reviewed." } }],
    ]);
    expect(notify).toHaveBeenCalledWith(
      session,
      expect.objectContaining({ title: "Approval recorded" }),
    );
  });

  it.each(["EXPIRED", "CANCELLED"])(
    "treats HTTP 200 %s as a separate recorded state",
    async (status) => {
      let current = row;
      api.mockImplementation(async (_url, options) => {
        if (options?.method !== "POST") return current as never;
        current = { ...row, status };
        return {
          ...current,
          trusted_approver_id: actorId,
          policy_evidence_refs: [],
          consumed_at: null,
          consumption_reference: null,
        } as never;
      });
      detail();
      await review("rejection");
      click("Confirm rejection");
      expect(
        await screen.findByText(
          status === "EXPIRED" ? /The approval expired/ : /The approval is cancelled/,
        ),
      ).toBeVisible();
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it("holds mutations after a lost response while the server still reports pending", async () => {
    api.mockImplementation(async (_url, options) => {
      if (options?.method === "POST") throw failure("network");
      return row as never;
    });
    const mounted = detail();
    await review();
    click(/Confirm .* approval/);
    await screen.findByText(/Decision outcome unknown/);
    click("Refresh approval");
    await waitFor(() => expect(button("Refresh approval")).toBeEnabled());
    expect(button("Review rejection")).toBeDisabled();
    mounted.unmount();
    detail();
    expect(await screen.findByText(/A prior decision outcome needs/)).toBeVisible();
    expect(writes()).toHaveLength(1);
  });

  it("closes and evicts a detail record after access is lost", async () => {
    api.mockResolvedValue(row);
    const { cache } = detail();
    await review();
    api.mockRejectedValue(failure("not_found", 404));
    click(/Confirm .* approval/);
    expect(await screen.findByText("Approval unavailable", { exact: true })).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(cache.getQueryData(approvalDetailQuery(session, approvalId).queryKey)).toBeUndefined(),
    );
    expect(writes()).toHaveLength(0);
  });

  it("does not post a previous account's confirmation after a delayed preflight read", async () => {
    api.mockResolvedValue(row);
    detail();
    await review();
    let finish!: (value: typeof row) => void;
    api.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }) as never,
    );
    click(/Confirm .* approval/);
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    setMemoryAccessToken("replacement-session");
    await act(async () => finish(row));
    expect(writes()).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it("shows local expiry without substituting a persisted status", async () => {
    api.mockResolvedValue({ ...row, expires_at: row.created_at });
    detail();
    expect(await screen.findByText(/Your device time suggests/)).toBeVisible();
    expect(button("Review approval")).toBeDisabled();
    expect(screen.getAllByText("Pending", { exact: true }).length).toBeGreaterThan(0);
  });

  it("reconciles a concurrent decision and does not attribute it to the caller", async () => {
    let current = row;
    api.mockImplementation(async (_url, options) => {
      if (options?.method === "POST") {
        current = { ...row, status: "REJECTED", approver_id: customerId };
        throw failure("conflict", 409);
      }
      return current as never;
    });
    detail();
    await review();
    click(/Confirm .* approval/);
    await screen.findByText(/The decision conflicted with the recorded state/);
    expect(screen.getByText(`Actor reference: ${customerId}`)).toBeVisible();
    expect(button("Review approval")).toBeDisabled();
    expect(notify).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(1);
  });
});

describe("customer controls", () => {
  it.each(["PENDING", "REJECTED", "EXPIRED", "CANCELLED"])(
    "never resumes a %s approval",
    async (status) => {
      api.mockResolvedValue({ approval_id: approvalId, status, expires_at: expires });
      customer();
      expect(await screen.findByRole("button", { name: "Resume execution" })).toBeDisabled();
      expect(button("Cancel execution").hasAttribute("disabled")).toBe(status !== "PENDING");
      expect(writes()).toHaveLength(0);
    },
  );

  it("blocks repeat resume and cancellation after an ambiguous 503", async () => {
    api.mockImplementation(async (url, options) => {
      if (options?.method === "POST") throw failure("unavailable", 503);
      return (
        url.endsWith("/approval")
          ? { approval_id: approvalId, status: "APPROVED", expires_at: expires }
          : execution
      ) as never;
    });
    customer();
    await screen.findByRole("button", { name: "Resume execution" });
    click("Resume execution");
    const confirm = button("Confirm resume");
    act(() => {
      confirm.click();
      confirm.click();
    });
    expect(
      await screen.findByText(/Outcome unknown. The backend may have committed/),
    ).toBeVisible();
    expect(button("Resume execution")).toBeDisabled();
    expect(button("Cancel execution")).toBeDisabled();
    expect(writes().map(([url]) => url)).toEqual([`${executionPath}/resume`]);
  });

  it("shows explicit cancellation and creates no automatic writes", async () => {
    api.mockResolvedValue({ approval_id: approvalId, status: "PENDING", expires_at: expires });
    customer();
    await screen.findByRole("button", { name: "Cancel execution" });
    click("Cancel execution");
    expect(screen.getByRole("dialog", { name: "Confirm execution cancellation" })).toBeVisible();
    click("Back");
    expect(writes()).toHaveLength(0);
  });

  it.each([
    ["resume", "APPROVED", "COMPLETED", null],
    ["cancellation", "PENDING", "CANCELLED", "CANCELLED"],
  ])(
    "reconciles a successful %s from persisted records",
    async (action, original, terminal, result) => {
      let committed = false;
      api.mockImplementation(async (url, options) => {
        if (options?.method === "POST") {
          committed = true;
          return (action === "resume" ? { ...execution, status: terminal } : undefined) as never;
        }
        return (
          url.endsWith("/approval")
            ? {
                approval_id: committed && !result ? null : approvalId,
                status: committed ? result : original,
                expires_at: committed && !result ? null : expires,
              }
            : { ...execution, status: committed ? terminal : execution.status }
        ) as never;
      });
      const { cache } = customer();
      const trigger = action === "resume" ? "Resume execution" : "Cancel execution";
      await screen.findByRole("button", { name: trigger });
      click(trigger);
      click(`Confirm ${action}`);
      expect(
        await screen.findByText(
          action === "resume" ? /record was refreshed after resume/ : /Cancellation is recorded/,
        ),
      ).toBeVisible();
      expect(writes().map(([url]) => url)).toEqual([
        `${executionPath}/${action === "resume" ? "resume" : "cancel"}`,
      ]);
      expect(
        cache.getQueryData(customerApprovalQuery(session, executionId).queryKey),
      ).toMatchObject({ status: result });
      expect(notify).toHaveBeenCalledTimes(1);
    },
  );

  it("does not post a changed approval snapshot", async () => {
    const pending = { approval_id: approvalId, status: "PENDING", expires_at: expires };
    api.mockResolvedValue(pending);
    customer();
    await screen.findByRole("button", { name: "Cancel execution" });
    click("Cancel execution");
    api.mockImplementation(
      async (url) =>
        (url.endsWith("/approval") ? { ...pending, status: "APPROVED" } : execution) as never,
    );
    click("Confirm cancellation");
    expect(await screen.findByText(/server state changed before submission/)).toBeVisible();
    expect(writes()).toHaveLength(0);
  });

  it("evicts customer approval data after a scoped read is denied", async () => {
    api.mockResolvedValue({ approval_id: approvalId, status: "APPROVED", expires_at: expires });
    const { cache } = customer();
    await screen.findByRole("button", { name: "Resume execution" });
    click("Resume execution");
    api.mockRejectedValue(failure("not_found", 404));
    click("Confirm resume");
    expect(await screen.findByText("Approval status unavailable")).toBeVisible();
    await waitFor(() =>
      expect(
        cache.getQueryData(customerApprovalQuery(session, executionId).queryKey),
      ).toBeUndefined(),
    );
    expect(writes()).toHaveLength(0);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reconciles an approval conflict during customer resume without claiming success", async () => {
    let expired = false;
    api.mockImplementation(async (url, options) => {
      if (options?.method === "POST") {
        expired = true;
        throw failure("conflict", 409);
      }
      return (
        url.endsWith("/approval")
          ? {
              approval_id: approvalId,
              status: expired ? "EXPIRED" : "APPROVED",
              expires_at: expires,
            }
          : { ...execution, status: expired ? "ESCALATED" : execution.status }
      ) as never;
    });
    customer();
    await screen.findByRole("button", { name: "Resume execution" });
    click("Resume execution");
    click("Confirm resume");
    expect(await screen.findByText(/action conflicts with the current server state/)).toBeVisible();
    expect(screen.getByText("Expired", { exact: true })).toBeVisible();
    expect(button("Resume execution")).toBeDisabled();
    expect(notify).not.toHaveBeenCalled();
  });
});
