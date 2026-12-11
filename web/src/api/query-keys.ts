export const queryKeys = {
  session: (sessionId: string) => ["session", sessionId] as const,
  authenticated: (sessionId: string, ...parts: readonly unknown[]) =>
    ["session", sessionId, ...parts] as const,
};
