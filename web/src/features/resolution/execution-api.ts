import { ApiError, apiRequest } from "@/api/client";
import type {
  ExecutionCreate,
  ExecutionPage,
  ExecutionView,
  GetExecutionApiV1ExecutionsExecutionIdGetData,
  ListExecutionsApiV1ExecutionsGetData,
  SubmitApiV1ExecutionsPostData,
} from "@/api/generated";

const submitPath: SubmitApiV1ExecutionsPostData["url"] = "/api/v1/executions";
const listPath: ListExecutionsApiV1ExecutionsGetData["url"] = "/api/v1/executions";
const detailPath: GetExecutionApiV1ExecutionsExecutionIdGetData["url"] =
  "/api/v1/executions/{execution_id}";

export type ExecutionPageRequest = Required<
  NonNullable<ListExecutionsApiV1ExecutionsGetData["query"]>
>;
export type ExecutionListItem = Pick<
  ExecutionView,
  "execution_id" | "customer_id" | "status" | "request" | "approval_id"
> & { created_at: string | null; updated_at: string | null };
export type ExecutionListPage = Pick<ExecutionPage, "limit" | "offset" | "total"> & {
  items: ExecutionListItem[];
};
export const recentExecutionPage = { limit: 10, offset: 0 } as const;

function invalidExecutionResponse(): never {
  throw new ApiError("invalid_response", "The execution service returned an invalid response.");
}

export function validateRequest(value: string): string | null {
  const length = value.trim().length;
  if (!length) return "Describe the issue before continuing.";
  if (length > 4000) return "The request must be 4,000 characters or fewer.";
  return null;
}

export function isExecutionId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function executionFields(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalidExecutionResponse();
  }
  const row = value as Record<string, unknown>;
  if (
    typeof row.execution_id !== "string" ||
    !isExecutionId(row.execution_id) ||
    typeof row.customer_id !== "string" ||
    !isExecutionId(row.customer_id) ||
    typeof row.status !== "string" ||
    typeof row.request !== "string"
  ) {
    return invalidExecutionResponse();
  }
  return {
    ...row,
    execution_id: row.execution_id,
    customer_id: row.customer_id,
    status: row.status,
    request: row.request,
    created_at: row.created_at,
    updated_at: row.updated_at,
    approval_id: row.approval_id,
  };
}

function execution(value: unknown): ExecutionView {
  const row = executionFields(value);
  if (typeof row.created_at !== "string" || typeof row.updated_at !== "string") {
    return invalidExecutionResponse();
  }
  return value as ExecutionView;
}

function listItem(value: unknown): ExecutionListItem {
  const row = executionFields(value);
  if (
    (row.created_at != null && typeof row.created_at !== "string") ||
    (row.updated_at != null && typeof row.updated_at !== "string")
  ) {
    return invalidExecutionResponse();
  }
  return {
    execution_id: row.execution_id,
    customer_id: row.customer_id,
    status: row.status,
    request: row.request,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
    approval_id:
      typeof row.approval_id === "string" && isExecutionId(row.approval_id)
        ? row.approval_id
        : null,
  };
}

export async function submitExecution(request: string, key: string): Promise<ExecutionView> {
  const body: ExecutionCreate = { request: request.trim() };
  return execution(
    await apiRequest<unknown>(submitPath, {
      method: "POST",
      body,
      headers: { "Idempotency-Key": key },
      timeoutMs: 90_000,
    }),
  );
}

export async function getExecution(id: string, signal?: AbortSignal): Promise<ExecutionView> {
  return execution(
    await apiRequest<unknown>(detailPath.replace("{execution_id}", encodeURIComponent(id)), {
      signal,
    }),
  );
}

export async function listExecutions(
  query: ExecutionPageRequest,
  signal?: AbortSignal,
): Promise<ExecutionListPage> {
  const page = await apiRequest<ExecutionPage>(listPath, { query, signal });
  if (
    !page ||
    !Array.isArray(page.items) ||
    !Number.isSafeInteger(page.total) ||
    page.total < 0 ||
    page.limit !== query.limit ||
    page.offset !== query.offset ||
    page.items.length > page.limit
  ) {
    return invalidExecutionResponse();
  }
  return {
    limit: page.limit,
    offset: page.offset,
    total: page.total,
    items: page.items.map(listItem),
  };
}
