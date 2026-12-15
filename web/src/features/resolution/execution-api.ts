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

export function validateRequest(value: string): string | null {
  const length = value.trim().length;
  if (!length) return "Describe the issue before continuing.";
  if (length > 4000) return "The request must be 4,000 characters or fewer.";
  return null;
}

export function isExecutionId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function execution(value: unknown): ExecutionView {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("invalid_response", "The execution service returned an invalid response.");
  }
  const row = value as Record<string, unknown>;
  for (const name of [
    "execution_id",
    "customer_id",
    "status",
    "request",
    "created_at",
    "updated_at",
  ] as const) {
    if (typeof row[name] !== "string") {
      throw new ApiError("invalid_response", "The execution service returned an invalid response.");
    }
  }
  if (!isExecutionId(row.execution_id as string) || !isExecutionId(row.customer_id as string)) {
    throw new ApiError("invalid_response", "The execution service returned an invalid response.");
  }
  return value as ExecutionView;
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

export async function listRecentExecutions(signal?: AbortSignal): Promise<ExecutionPage> {
  const page = await apiRequest<ExecutionPage>(listPath, {
    query: { limit: 10, offset: 0 },
    signal,
  });
  if (!page || !Array.isArray(page.items) || typeof page.total !== "number") {
    throw new ApiError("invalid_response", "The execution service returned an invalid response.");
  }
  return { ...page, items: page.items.map(execution) };
}
