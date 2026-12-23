import type { ApiError } from "@/api/client";
import type { AuthenticatedAccount } from "@/api/auth";

export type AuthState =
  | { status: "unauthenticated"; logoutUnconfirmed?: boolean; signedOut?: boolean }
  | { status: "authenticating" }
  | { status: "authenticated"; account: AuthenticatedAccount; expiresAt: string; sessionId: string }
  | { status: "session-expired" }
  | { status: "authentication-error"; error: ApiError };

export type LogoutResult = { serverRevoked: boolean };

export type AuthContextValue = {
  state: AuthState;
  login: (email: string, password: string) => Promise<AuthenticatedAccount | null>;
  logout: () => Promise<LogoutResult>;
};
