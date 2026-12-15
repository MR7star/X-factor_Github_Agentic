import { ApiError, apiRequest } from "@/api/client";
import type {
  GetDocumentApiV1PolicyDocumentsDocumentIdGetData,
  ListDocumentsApiV1PolicyDocumentsGetData,
  PolicyReadinessResponse,
  PolicySearchInput,
  SearchPolicyApiV1PolicySearchPostData,
} from "@/api/generated";

export type PolicyDocumentSummary = {
  id: string;
  policy_identifier: string;
  title: string;
  version: string;
  category: string;
  effective_date: string;
};
export type PolicySection = { section_identifier: string; section_title: string; text: string };
export type PolicyDocumentDetail = Omit<PolicyDocumentSummary, "id"> & {
  sections: PolicySection[];
};
export type PolicyEvidence = {
  policy_identifier: string;
  title: string;
  version: string;
  section_identifier: string;
  section_title: string;
  chunk_identifier: string;
  excerpt: string;
  score: number;
};
export type PolicySearchResponse = {
  retrieval_status: "matched" | "no_match" | "unavailable";
  results: PolicyEvidence[];
};

const listPath: ListDocumentsApiV1PolicyDocumentsGetData["url"] = "/api/v1/policy/documents";
const detailPath: GetDocumentApiV1PolicyDocumentsDocumentIdGetData["url"] =
  "/api/v1/policy/documents/{document_id}";
const searchPath: SearchPolicyApiV1PolicySearchPostData["url"] = "/api/v1/policy/search";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("invalid_response", "The policy service returned an invalid response.");
  }
  return value as Record<string, unknown>;
}

function string(value: unknown): string {
  if (typeof value !== "string")
    throw new ApiError("invalid_response", "The policy service returned an invalid response.");
  return value;
}

function summary(value: unknown): PolicyDocumentSummary {
  const row = record(value);
  return {
    id: string(row.id),
    policy_identifier: string(row.policy_identifier),
    title: string(row.title),
    version: string(row.version),
    category: string(row.category),
    effective_date: string(row.effective_date),
  };
}

export async function listPolicyDocuments(signal: AbortSignal): Promise<PolicyDocumentSummary[]> {
  const data: unknown = await apiRequest(listPath, { signal });
  if (!Array.isArray(data))
    throw new ApiError("invalid_response", "The policy service returned an invalid response.");
  return data.map(summary);
}

export async function getPolicyDocument(
  id: string,
  signal: AbortSignal,
): Promise<PolicyDocumentDetail> {
  const data: unknown = await apiRequest(
    detailPath.replace("{document_id}", encodeURIComponent(id)),
    {
      signal,
    },
  );
  const row = record(data);
  if (!Array.isArray(row.sections))
    throw new ApiError("invalid_response", "The policy service returned an invalid response.");
  return {
    policy_identifier: string(row.policy_identifier),
    title: string(row.title),
    version: string(row.version),
    category: string(row.category),
    effective_date: string(row.effective_date),
    sections: row.sections.map((value) => {
      const section = record(value);
      return {
        section_identifier: string(section.section_identifier),
        section_title: string(section.section_title),
        text: string(section.text),
      };
    }),
  };
}

export async function searchPolicies(
  body: PolicySearchInput,
  signal: AbortSignal,
): Promise<PolicySearchResponse> {
  const data: unknown = await apiRequest(searchPath, {
    method: "POST",
    body,
    signal,
    timeoutMs: 60_000,
  });
  const row = record(data);
  if (row.retrieval_status === "unavailable")
    return { retrieval_status: "unavailable", results: [] };
  if (row.retrieval_status !== "matched" && row.retrieval_status !== "no_match")
    throw new ApiError("invalid_response", "The policy service returned an invalid response.");
  if (!Array.isArray(row.results))
    throw new ApiError("invalid_response", "The policy service returned an invalid response.");
  const results = row.results.map((value): PolicyEvidence => {
    const item = record(value);
    if (typeof item.score !== "number" || !Number.isFinite(item.score))
      throw new ApiError("invalid_response", "The policy service returned an invalid response.");
    return {
      policy_identifier: string(item.policy_identifier),
      title: string(item.title),
      version: string(item.version),
      section_identifier: string(item.section_identifier),
      section_title: string(item.section_title),
      chunk_identifier: string(item.chunk_identifier),
      excerpt: string(item.excerpt),
      score: item.score,
    };
  });
  return { retrieval_status: row.retrieval_status, results };
}

export function readinessDescription(value: PolicyReadinessResponse): string {
  if (value.embedding_configuration === "missing") return "Embedding provider is not configured.";
  switch (value.index_status) {
    case "ready":
      return "Index available for retrieval.";
    case "empty":
      return "The index is empty.";
    case "missing":
      return "No policy index is available.";
    case "unconfigured":
      return "Policy retrieval is not configured.";
    case "corrupt":
      return "The policy index failed integrity validation.";
    case "stale":
      return "The index does not match the current policy records.";
    case "incompatible":
      return "The index is incompatible with the configured embedding provider.";
  }
}
