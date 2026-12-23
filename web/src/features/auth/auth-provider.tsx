import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ApiError,
  getMemoryAccessToken,
  setMemoryAccessToken,
  setUnauthorizedHandler,
} from "@/api/client";
import { authApi, parseAuthenticatedAccount, type AuthenticatedAccount } from "@/api/auth";
import { AuthContext } from "@/features/auth/auth-context";
import type { AuthState, LogoutResult } from "@/features/auth/auth-types";
const MAX_TIMER_MS = 2_147_000_000;

function clearQueryData(queryClient: ReturnType<typeof useQueryClient>): void {
  void queryClient.cancelQueries();
  queryClient.clear();
}

function genericAuthenticationError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (
    error instanceof Error &&
    error.message === "The account response contains an unsupported role."
  ) {
    return new ApiError("invalid_response", "The service returned an unsupported account role.");
  }
  return new ApiError(
    "invalid_response",
    "The service returned an invalid authentication response.",
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: "unauthenticated" });
  const stateRef = useRef(state);
  const activeTokenRef = useRef<string | null>(null);
  const operationRef = useRef(0);
  const loginPromiseRef = useRef<Promise<AuthenticatedAccount | null> | null>(null);
  const loginControllerRef = useRef<AbortController | null>(null);
  const expiryTimerRef = useRef<number | null>(null);
  const logoutPromiseRef = useRef<Promise<LogoutResult> | null>(null);

  const transition = useCallback((next: AuthState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const clearLocalSession = useCallback(() => {
    activeTokenRef.current = null;
    setMemoryAccessToken(null);
    if (expiryTimerRef.current !== null) window.clearTimeout(expiryTimerRef.current);
    expiryTimerRef.current = null;
    clearQueryData(queryClient);
  }, [queryClient]);

  const expireSession = useCallback(
    (expectedToken: string) => {
      if (activeTokenRef.current !== expectedToken || stateRef.current.status !== "authenticated") {
        return;
      }
      operationRef.current += 1;
      loginControllerRef.current?.abort();
      clearLocalSession();
      transition({ status: "session-expired" });
    },
    [clearLocalSession, transition],
  );

  useEffect(() => {
    setUnauthorizedHandler((token) => expireSession(token));
    return () => {
      setUnauthorizedHandler(undefined);
      activeTokenRef.current = null;
      setMemoryAccessToken(null);
      if (expiryTimerRef.current !== null) window.clearTimeout(expiryTimerRef.current);
      loginControllerRef.current?.abort();
    };
  }, [expireSession]);

  const login = useCallback(
    (email: string, password: string): Promise<AuthenticatedAccount | null> => {
      if (loginPromiseRef.current) return loginPromiseRef.current;
      const pending = (async () => {
        if (logoutPromiseRef.current) await logoutPromiseRef.current;
        const operation = ++operationRef.current;
        loginControllerRef.current?.abort();
        const controller = new AbortController();
        loginControllerRef.current = controller;
        clearLocalSession();
        transition({ status: "authenticating" });

        try {
          const response = await authApi.login(
            { email: email.trim().toLowerCase(), password },
            controller.signal,
          );
          if (operation !== operationRef.current) return null;
          if (
            typeof response.access_token !== "string" ||
            !response.access_token.trim() ||
            typeof response.token_type !== "string" ||
            response.token_type.toLowerCase() !== "bearer" ||
            typeof response.expires_at !== "string"
          ) {
            throw new ApiError(
              "invalid_response",
              "The service returned an invalid sign-in response.",
            );
          }
          const expiry = Date.parse(response.expires_at);
          if (!Number.isFinite(expiry)) {
            throw new ApiError(
              "invalid_response",
              "The service returned an invalid sign-in response.",
            );
          }
          if (expiry <= Date.now()) {
            clearLocalSession();
            transition({ status: "session-expired" });
            return null;
          }

          setMemoryAccessToken(response.access_token);
          activeTokenRef.current = response.access_token;
          const account = parseAuthenticatedAccount(
            await authApi.me(response.access_token, controller.signal, false),
          );
          if (
            operation !== operationRef.current ||
            activeTokenRef.current !== response.access_token ||
            Date.parse(response.expires_at) <= Date.now()
          ) {
            if (activeTokenRef.current === response.access_token) clearLocalSession();
            return null;
          }

          const authenticated: AuthState = {
            status: "authenticated",
            account,
            expiresAt: response.expires_at,
            sessionId: crypto.randomUUID(),
          };
          transition(authenticated);
          const scheduleExpiry = () => {
            const remaining = Date.parse(authenticated.expiresAt) - Date.now();
            if (remaining <= 0) {
              expireSession(response.access_token);
              return;
            }
            expiryTimerRef.current = window.setTimeout(
              scheduleExpiry,
              Math.min(remaining, MAX_TIMER_MS),
            );
          };
          scheduleExpiry();
          return account;
        } catch (error) {
          if (operation !== operationRef.current || controller.signal.aborted) return null;
          clearLocalSession();
          const normalized = genericAuthenticationError(error);
          transition({ status: "authentication-error", error: normalized });
          throw normalized;
        }
      })();
      loginPromiseRef.current = pending;
      void pending
        .finally(() => {
          if (loginPromiseRef.current === pending) loginPromiseRef.current = null;
        })
        .catch(() => undefined);
      return pending;
    },
    [clearLocalSession, expireSession, transition],
  );

  const logout = useCallback((): Promise<LogoutResult> => {
    if (logoutPromiseRef.current) return logoutPromiseRef.current;
    const token = activeTokenRef.current ?? getMemoryAccessToken();
    operationRef.current += 1;
    loginPromiseRef.current = null;
    loginControllerRef.current?.abort();
    clearLocalSession();
    transition({ status: "unauthenticated", signedOut: true });
    if (!token) return Promise.resolve({ serverRevoked: false });

    const pending = (async (): Promise<LogoutResult> => {
      try {
        await authApi.logout(token);
        return { serverRevoked: true };
      } catch {
        if (stateRef.current.status === "unauthenticated") {
          transition({ status: "unauthenticated", signedOut: true, logoutUnconfirmed: true });
        }
        return { serverRevoked: false };
      } finally {
        logoutPromiseRef.current = null;
      }
    })();
    logoutPromiseRef.current = pending;
    return pending;
  }, [clearLocalSession, transition]);

  useEffect(() => {
    const checkExpiry = () => {
      const current = stateRef.current;
      if (current.status === "authenticated" && Date.parse(current.expiresAt) <= Date.now()) {
        expireSession(activeTokenRef.current ?? "");
      }
    };
    document.addEventListener("visibilitychange", checkExpiry);
    window.addEventListener("focus", checkExpiry);
    return () => {
      document.removeEventListener("visibilitychange", checkExpiry);
      window.removeEventListener("focus", checkExpiry);
    };
  }, [expireSession]);

  const value = useMemo(() => ({ state, login, logout }), [state, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
