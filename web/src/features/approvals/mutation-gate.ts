import { useEffect, useSyncExternalStore } from "react";

export type GateState = "idle" | "pending" | "uncertain";
const states = new Map<string, GateState>();
const listeners = new Set<() => void>();
let activeSession: string | null = null;
const emit = () => {
  for (const listener of listeners) listener();
};
const keyFor = (sessionId: string, resource: string) => `${sessionId}:${resource}`;

export function activateMutationSession(sessionId: string): void {
  if (activeSession === sessionId) return;
  activeSession = sessionId;
  states.clear();
  emit();
}

export function gateState(sessionId: string, resource: string): GateState {
  return states.get(keyFor(sessionId, resource)) ?? "idle";
}

export function beginMutation(sessionId: string, resource: string): boolean {
  if (activeSession !== sessionId || gateState(sessionId, resource) !== "idle") return false;
  states.set(keyFor(sessionId, resource), "pending");
  emit();
  return true;
}

export function settleMutation(
  sessionId: string,
  resource: string,
  state: "idle" | "uncertain",
): void {
  if (activeSession !== sessionId) return;
  const key = keyFor(sessionId, resource);
  if (state === "idle") states.delete(key);
  else states.set(key, state);
  emit();
}

export function useMutationGate(sessionId: string, resource: string): GateState {
  useEffect(() => activateMutationSession(sessionId), [sessionId]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => gateState(sessionId, resource),
  );
}
