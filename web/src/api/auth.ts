import type {
  LoginApiV1AuthLoginPostData,
  MeApiV1AuthMeGetData,
  LogoutApiV1AuthLogoutPostData,
  SignupApiV1AuthSignupPostData,
  TokenResponse,
  UserResponse,
} from "@/api/generated";
import { apiRequest } from "@/api/client";

export type AuthenticatedRole = "CUSTOMER" | "APPROVER" | "ADMIN";
export type AuthenticatedAccount = Omit<UserResponse, "role"> & { role: AuthenticatedRole };

const authPaths: {
  login: LoginApiV1AuthLoginPostData["url"];
  me: MeApiV1AuthMeGetData["url"];
  logout: LogoutApiV1AuthLogoutPostData["url"];
  signup: SignupApiV1AuthSignupPostData["url"];
} = {
  login: "/api/v1/auth/login",
  me: "/api/v1/auth/me",
  logout: "/api/v1/auth/logout",
  signup: "/api/v1/auth/signup",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function parseAuthenticatedAccount(value: unknown): AuthenticatedAccount {
  if (!isRecord(value)) throw new Error("The account response is malformed.");
  const { id, email, role, customer_id: customerId } = value;
  if (role !== "CUSTOMER" && role !== "APPROVER" && role !== "ADMIN") {
    throw new Error("The account response contains an unsupported role.");
  }
  if (
    !isUuid(id) ||
    typeof email !== "string" ||
    email.length > 320 ||
    !email.includes("@") ||
    (customerId !== null && !isUuid(customerId))
  ) {
    throw new Error("The account response is malformed.");
  }
  const account: UserResponse = { id, email, role, customer_id: customerId };
  return { ...account, role };
}

export const authApi = {
  signup(
    account: SignupApiV1AuthSignupPostData["body"],
    signal?: AbortSignal,
  ): Promise<UserResponse> {
    return apiRequest<UserResponse>(authPaths.signup, {
      method: "POST",
      body: account,
      auth: "none",
      signal,
      timeoutMs: 15_000,
    });
  },

  login(
    credentials: LoginApiV1AuthLoginPostData["body"],
    signal?: AbortSignal,
  ): Promise<TokenResponse> {
    return apiRequest<TokenResponse>(authPaths.login, {
      method: "POST",
      body: credentials,
      auth: "none",
      signal,
      timeoutMs: 15_000,
    });
  },

  me(accessToken: string, signal?: AbortSignal, handleUnauthorized = false): Promise<UserResponse> {
    return apiRequest<UserResponse>(authPaths.me, {
      accessToken,
      signal,
      timeoutMs: 10_000,
      handleUnauthorized,
    });
  },

  logout(accessToken: string, signal?: AbortSignal): Promise<void> {
    return apiRequest<void>(authPaths.logout, {
      method: "POST",
      accessToken,
      signal,
      timeoutMs: 5_000,
    });
  },
};
