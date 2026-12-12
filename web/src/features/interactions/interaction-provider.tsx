import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Check, CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";

export type NotificationSeverity = "success" | "error" | "warning" | "information";
export type NotificationInput = {
  severity: NotificationSeverity;
  title: string;
  description?: string;
};
export type SessionNotification = NotificationInput & {
  id: string;
  createdAt: string;
  read: boolean;
};
type InteractionContextValue = {
  notifications: SessionNotification[];
  unreadCount: number;
  notify: (input: NotificationInput) => string | null;
  notifyForSession: (sessionId: string, input: NotificationInput) => string | null;
  markRead: (id: string) => void;
  markAllRead: () => void;
  dismiss: (id: string) => void;
  clear: () => void;
};
const InteractionContext = createContext<InteractionContextValue | null>(null);
const MAX_NOTIFICATIONS = 50;
const MAX_TOASTS = 4;

function boundedText(value: string | undefined, maxLength: number): string | undefined {
  if (!value) return undefined;
  return value.slice(0, maxLength);
}

export function InteractionProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const sessionId = state.status === "authenticated" ? state.sessionId : null;
  const currentSessionRef = useRef(sessionId);
  useLayoutEffect(() => {
    currentSessionRef.current = sessionId;
  }, [sessionId]);

  return (
    <SessionInteractionProvider
      key={sessionId ?? "anonymous"}
      sessionId={sessionId}
      currentSessionRef={currentSessionRef}
    >
      {children}
    </SessionInteractionProvider>
  );
}

function SessionInteractionProvider({
  children,
  sessionId,
  currentSessionRef,
}: {
  children: ReactNode;
  sessionId: string | null;
  currentSessionRef: { current: string | null };
}) {
  const [notifications, setNotifications] = useState<SessionNotification[]>([]);
  const [toasts, setToasts] = useState<SessionNotification[]>([]);
  const notificationsRef = useRef(notifications);
  const toastsRef = useRef(toasts);
  const timeoutRefs = useRef(new Map<string, number>());

  const replaceNotifications = useCallback((next: SessionNotification[]) => {
    notificationsRef.current = next;
    setNotifications(next);
  }, []);
  const replaceToasts = useCallback((next: SessionNotification[]) => {
    toastsRef.current = next;
    setToasts(next);
  }, []);

  useEffect(
    () => () => {
      for (const timeout of timeoutRefs.current.values()) window.clearTimeout(timeout);
      timeoutRefs.current.clear();
    },
    [],
  );

  const notifyForSession = useCallback(
    (expectedSessionId: string, input: NotificationInput): string | null => {
      if (
        !sessionId ||
        sessionId !== expectedSessionId ||
        currentSessionRef.current !== expectedSessionId
      ) {
        return null;
      }
      const title = boundedText(input.title.trim(), 120);
      const description = boundedText(input.description?.trim(), 320);
      if (!title) return null;

      const now = Date.now();
      const duplicate = notificationsRef.current.find(
        (item) =>
          item.title === title &&
          item.description === description &&
          item.severity === input.severity &&
          now - Date.parse(item.createdAt) < 2_000,
      );
      if (duplicate) return duplicate.id;

      const notification: SessionNotification = {
        id: crypto.randomUUID(),
        severity: input.severity,
        title,
        ...(description ? { description } : {}),
        createdAt: new Date(now).toISOString(),
        read: false,
      };
      replaceNotifications([notification, ...notificationsRef.current].slice(0, MAX_NOTIFICATIONS));

      const nextToasts = [...toastsRef.current, notification].slice(-MAX_TOASTS);
      for (const [id, timeout] of timeoutRefs.current) {
        if (!nextToasts.some((toast) => toast.id === id)) {
          window.clearTimeout(timeout);
          timeoutRefs.current.delete(id);
        }
      }
      replaceToasts(nextToasts);
      const duration =
        input.severity === "error" ? 8_000 : input.severity === "warning" ? 7_000 : 5_000;
      const timeout = window.setTimeout(() => {
        timeoutRefs.current.delete(notification.id);
        if (currentSessionRef.current === expectedSessionId) {
          replaceToasts(toastsRef.current.filter(({ id }) => id !== notification.id));
        }
      }, duration);
      timeoutRefs.current.set(notification.id, timeout);
      return notification.id;
    },
    [currentSessionRef, replaceNotifications, replaceToasts, sessionId],
  );

  const notify = useCallback(
    (input: NotificationInput) => (sessionId ? notifyForSession(sessionId, input) : null),
    [notifyForSession, sessionId],
  );
  const markRead = useCallback(
    (id: string) =>
      replaceNotifications(
        notificationsRef.current.map((item) => (item.id === id ? { ...item, read: true } : item)),
      ),
    [replaceNotifications],
  );
  const markAllRead = useCallback(
    () => replaceNotifications(notificationsRef.current.map((item) => ({ ...item, read: true }))),
    [replaceNotifications],
  );
  const dismiss = useCallback(
    (id: string) => {
      replaceNotifications(notificationsRef.current.filter((item) => item.id !== id));
      const timeout = timeoutRefs.current.get(id);
      if (timeout !== undefined) window.clearTimeout(timeout);
      timeoutRefs.current.delete(id);
      replaceToasts(toastsRef.current.filter((toast) => toast.id !== id));
    },
    [replaceNotifications, replaceToasts],
  );
  const clear = useCallback(() => {
    replaceNotifications([]);
    for (const timeout of timeoutRefs.current.values()) window.clearTimeout(timeout);
    timeoutRefs.current.clear();
    replaceToasts([]);
  }, [replaceNotifications, replaceToasts]);
  const dismissToast = useCallback(
    (id: string) => {
      const timeout = timeoutRefs.current.get(id);
      if (timeout !== undefined) window.clearTimeout(timeout);
      timeoutRefs.current.delete(id);
      replaceToasts(toastsRef.current.filter((toast) => toast.id !== id));
    },
    [replaceToasts],
  );
  const value = useMemo<InteractionContextValue>(
    () => ({
      notifications,
      unreadCount: notifications.filter(({ read }) => !read).length,
      notify,
      notifyForSession,
      markRead,
      markAllRead,
      dismiss,
      clear,
    }),
    [notifications, notify, notifyForSession, markRead, markAllRead, dismiss, clear],
  );

  return (
    <InteractionContext.Provider value={value}>
      {children}
      {sessionId && toasts.length > 0 && <ToastViewport toasts={toasts} dismiss={dismissToast} />}
    </InteractionContext.Provider>
  );
}

function ToastViewport({
  toasts,
  dismiss,
}: {
  toasts: SessionNotification[];
  dismiss: (id: string) => void;
}) {
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[70] flex flex-col items-end gap-2 sm:left-auto sm:right-4 sm:w-[min(24rem,calc(100vw-2rem))]">
      {toasts.map((toast) => {
        const { Icon, label, color } = severityPresentation[toast.severity];
        return (
          <article
            key={toast.id}
            role={toast.severity === "error" ? "alert" : "status"}
            className="pointer-events-auto flex w-full items-start gap-3 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-overlay motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-reduce:animate-none"
          >
            <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${color}`} />
            <div className="min-w-0 flex-1">
              <p className="text-[0.6875rem] font-semibold uppercase tracking-wide text-muted-foreground">
                {label}
              </p>
              <h2 className="mt-0.5 text-sm font-semibold">{toast.title}</h2>
              {toast.description && (
                <p className="mt-1 break-words text-sm text-muted-foreground">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              aria-label={`Dismiss ${label.toLowerCase()} message`}
              className="grid size-8 shrink-0 place-items-center rounded hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => dismiss(toast.id)}
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </article>
        );
      })}
    </div>
  );
}

const severityPresentation = {
  success: { Icon: Check, label: "Success", color: "text-success" },
  error: { Icon: CircleAlert, label: "Error", color: "text-destructive" },
  warning: { Icon: TriangleAlert, label: "Warning", color: "text-warning" },
  information: { Icon: Info, label: "Information", color: "text-primary" },
} satisfies Record<NotificationSeverity, { Icon: typeof Info; label: string; color: string }>;

// eslint-disable-next-line react-refresh/only-export-components -- Context hook belongs beside its provider.
export function useInteractions() {
  const context = useContext(InteractionContext);
  if (!context) throw new Error("useInteractions must be used inside InteractionProvider");
  return context;
}
