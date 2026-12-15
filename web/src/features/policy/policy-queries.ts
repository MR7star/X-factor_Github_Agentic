import { queryOptions } from "@tanstack/react-query";
import { ApiError, apiRequest } from "@/api/client";
import type { PolicyReadinessResponse } from "@/api/generated";
import { queryKeys } from "@/api/query-keys";
import { getPolicyDocument, listPolicyDocuments } from "./policy-api";

async function protectedRead<T>(
  read: () => Promise<T>,
  onAuthorizationLoss: () => void,
): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      onAuthorizationLoss();
      return null;
    }
    throw error;
  }
}

export function policyReadinessQuery(sessionId: string, onAuthorizationLoss: () => void) {
  return queryOptions({
    queryKey: queryKeys.authenticated(sessionId, "policy", "readiness"),
    queryFn: ({ signal }) =>
      protectedRead(
        () => apiRequest<PolicyReadinessResponse>("/api/v1/policy/readiness", { signal }),
        onAuthorizationLoss,
      ),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function policyLibraryQuery(sessionId: string, onAuthorizationLoss: () => void) {
  return queryOptions({
    queryKey: queryKeys.authenticated(sessionId, "policy", "documents"),
    queryFn: ({ signal }) => protectedRead(() => listPolicyDocuments(signal), onAuthorizationLoss),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function policyDocumentQuery(
  sessionId: string,
  documentId: string,
  onAuthorizationLoss: () => void,
) {
  return queryOptions({
    queryKey: queryKeys.authenticated(sessionId, "policy", "document", documentId),
    queryFn: ({ signal }) =>
      protectedRead(() => getPolicyDocument(documentId, signal), onAuthorizationLoss),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
