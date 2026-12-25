import { useState } from "react";
import { Bell, CheckCheck, Circle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  useInteractions,
  type SessionNotification,
} from "@/features/interactions/interaction-provider";

function timestamp(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value),
  );
}

const severityLabel = {
  success: "Success",
  error: "Error",
  warning: "Warning",
  information: "Information",
} satisfies Record<SessionNotification["severity"], string>;

export function NotificationCenter() {
  const [open, setOpen] = useState(false);
  const { notifications, unreadCount, markRead, markAllRead, dismiss, clear } = useInteractions();

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Notifications, ${unreadCount} unread`}
          className="relative shrink-0"
        >
          <Bell aria-hidden="true" />
          {unreadCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 grid min-h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[0.625rem] font-semibold leading-none text-primary-foreground"
            >
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="flex h-dvh max-h-dvh w-[min(25rem,94vw)] flex-col gap-0 overflow-hidden rounded-none border-y-0 p-0 motion-safe:animate-in motion-safe:slide-in-from-right motion-reduce:animate-none"
      >
        <SheetTitle className="sr-only">Notifications</SheetTitle>
        <SheetDescription className="sr-only">
          These notifications are stored only for this signed-in session and are cleared on sign
          out.
        </SheetDescription>
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-5 pr-14">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Notifications</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Current session only · {unreadCount} unread
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Mark all notifications as read"
              title="Mark all as read"
              disabled={unreadCount === 0}
              onClick={markAllRead}
            >
              <CheckCheck aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Clear notification history"
              title="Clear history"
              disabled={notifications.length === 0}
              onClick={clear}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        </header>
        {notifications.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 text-center">
            <span className="grid size-11 place-items-center rounded-lg border border-border bg-secondary text-muted-foreground">
              <Bell aria-hidden="true" className="size-5" />
            </span>
            <h3 className="mt-2 text-sm font-semibold">You’re all caught up</h3>
            <p className="max-w-xs text-sm leading-6 text-muted-foreground">
              Feedback from actions in this session will appear here.
            </p>
          </div>
        ) : (
          <ol
            aria-label="Session notification history"
            className="min-h-0 flex-1 divide-y divide-border overflow-y-auto"
          >
            {notifications.map((item) => (
              <li key={item.id} className="flex items-start gap-3 px-5 py-4">
                <span className="mt-1 grid size-7 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground">
                  <span aria-hidden="true" className="text-[0.625rem] font-bold">
                    {severityLabel[item.severity].slice(0, 1)}
                  </span>
                  <span className="sr-only">{severityLabel[item.severity]}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="mb-1 text-xs font-medium tracking-tight text-muted-foreground">
                    {severityLabel[item.severity]}
                  </p>
                  <div className="flex items-start gap-2">
                    <h3 className="min-w-0 flex-1 break-words text-sm font-semibold">
                      {item.title}
                    </h3>
                    {!item.read && (
                      <span className="mt-1 inline-flex items-center gap-1 text-[0.625rem] font-medium text-primary">
                        <Circle aria-hidden="true" className="size-1.5 fill-current" />
                        <span>Unread</span>
                      </span>
                    )}
                  </div>
                  {item.description && (
                    <p className="mt-1 break-words text-sm leading-5 text-muted-foreground">
                      {item.description}
                    </p>
                  )}
                  <time
                    dateTime={item.createdAt}
                    className="mt-2 block text-xs text-muted-foreground"
                  >
                    {timestamp(item.createdAt)}
                  </time>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {!item.read && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => markRead(item.id)}
                      >
                        Mark as read
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Dismiss notification: ${item.title}`}
                      onClick={() => dismiss(item.id)}
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
        <footer className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
          Notifications are temporary and belong only to this session.
        </footer>
      </SheetContent>
    </Sheet>
  );
}
