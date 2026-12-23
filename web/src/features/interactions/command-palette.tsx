import { useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { LayoutGrid, Monitor, Moon, Search, Sun } from "lucide-react";
import { useNavigate } from "react-router";
import type { AuthenticatedAccount } from "@/api/auth";
import { navigationIcon } from "@/components/layout/navigation-icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTheme } from "@/components/shared/theme-provider";
import {
  commandsFor,
  safeCommandDestination,
  searchCommands,
  type CommandDefinition,
} from "./command-registry";
import { commandShortcutLabel } from "./keyboard-shortcuts";

const themeIcons = { Sun, Moon, Monitor };

export function CommandPalette({
  open,
  onOpenChange,
  account,
  canToggleSidebar,
  onToggleSidebar,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: AuthenticatedAccount;
  canToggleSidebar: boolean;
  onToggleSidebar: () => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { setTheme } = useTheme();
  const commands = useMemo(
    () => commandsFor(account.role, canToggleSidebar),
    [account.role, canToggleSidebar],
  );
  const results = useMemo(() => searchCommands(commands, query), [commands, query]);
  const activeCommand = results[activeIndex];

  function changeOpen(next: boolean) {
    if (!next) {
      setQuery("");
      setActiveIndex(0);
    }
    onOpenChange(next);
  }

  function execute(command: CommandDefinition | undefined) {
    if (
      !command ||
      command.availability !== "available" ||
      !command.requiredRoles.includes(account.role)
    ) {
      return;
    }
    if (command.destination) {
      const destination = safeCommandDestination(command.destination);
      if (destination) navigate(destination);
    } else if (command.theme) {
      setTheme(command.theme);
    } else if (command.action === "toggle-sidebar" && canToggleSidebar) {
      onToggleSidebar();
    }
    changeOpen(false);
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && results.length) {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % results.length);
    } else if (event.key === "ArrowUp" && results.length) {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      execute(activeCommand);
    }
  }

  const grouped = results.reduce<Map<string, CommandDefinition[]>>((groups, command) => {
    const items = groups.get(command.category) ?? [];
    items.push(command);
    groups.set(command.category, items);
    return groups;
  }, new Map());
  const platformShortcut = commandShortcutLabel();

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent
        className="top-[12vh] max-h-[min(72vh,42rem)] -translate-y-0 gap-0 overflow-hidden p-0 shadow-2xl motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-reduce:animate-none sm:top-[16vh]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          searchRef.current?.focus();
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Search actions and navigation</DialogTitle>
          <DialogDescription>
            Search available pages and appearance actions in your signed-in workspace.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <input
            ref={searchRef}
            role="combobox"
            aria-label="Search actions and navigation"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="command-results"
            aria-activedescendant={activeCommand ? `command-${activeCommand.id}` : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onSearchKeyDown}
            placeholder="Search actions and navigation..."
            className="h-14 w-full min-w-0 border-0 bg-transparent px-0 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-0"
          />
          <kbd className="hidden shrink-0 rounded border border-border bg-secondary px-1.5 py-1 text-[0.6875rem] text-muted-foreground sm:inline">
            {platformShortcut}
          </kbd>
        </div>

        <div
          id="command-results"
          role="listbox"
          aria-label="Available commands"
          className="min-h-24 flex-1 overflow-y-auto overscroll-contain p-2"
        >
          {results.length === 0 ? (
            <div className="flex min-h-32 flex-col items-center justify-center gap-2 px-4 text-center">
              <Search aria-hidden="true" className="size-5 text-muted-foreground" />
              <p className="text-sm font-medium">No matching commands</p>
              <p className="text-xs text-muted-foreground">
                Try a page name, appearance, or navigation action.
              </p>
            </div>
          ) : (
            [...grouped].map(([category, items]) => (
              <div key={category} role="group" aria-label={category} className="mb-2 last:mb-0">
                <p className="px-2.5 py-2 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {category}
                </p>
                {items.map((command) => {
                  const index = results.findIndex(({ id }) => id === command.id);
                  const selected = index === activeIndex;
                  const Icon =
                    command.icon === "Sun" || command.icon === "Moon" || command.icon === "Monitor"
                      ? themeIcons[command.icon]
                      : command.icon === "LayoutGrid" && command.action
                        ? LayoutGrid
                        : navigationIcon(command.icon);
                  return (
                    <button
                      id={`command-${command.id}`}
                      key={command.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseMove={() => setActiveIndex(index)}
                      onClick={() => execute(command)}
                      className={`flex min-h-12 w-full items-center gap-3 rounded-md px-2.5 py-2 text-left outline-none transition-colors motion-reduce:transition-none ${selected ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-accent/60"}`}
                    >
                      <span className="grid size-8 shrink-0 place-items-center rounded border border-border bg-background text-muted-foreground">
                        <Icon aria-hidden="true" className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{command.label}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {command.description}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-[0.6875rem] text-muted-foreground">
          <span>Application navigation and actions only</span>
          <span className="hidden items-center gap-1 sm:inline-flex">
            <kbd className="rounded border border-border px-1">↑</kbd>
            <kbd className="rounded border border-border px-1">↓</kbd>
            <span>to navigate</span>
            <kbd className="ml-1 rounded border border-border px-1">Enter</kbd>
            <span>to open</span>
          </span>
          <span className="sr-only">
            Use arrow up and down to select a command and Enter to run it. Press Escape to close.
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
