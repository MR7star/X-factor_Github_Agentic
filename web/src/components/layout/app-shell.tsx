import { Menu, PanelLeftOpen, Search } from "lucide-react";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router";
import type { AuthenticatedAccount } from "@/api/auth";
import { LoadingState } from "@/components/shared/states";
import { ThemeSwitcher } from "@/components/shared/theme-switcher";
import { NotificationCenter } from "@/components/layout/notification-center";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useAuth } from "@/features/auth/auth-context";
import { CommandPalette } from "@/features/interactions/command-palette";
import {
  commandShortcutLabel,
  useCommandPaletteShortcut,
} from "@/features/interactions/keyboard-shortcuts";
import { AccountMenu } from "./account-menu";
import { AppSidebar } from "./app-sidebar";
import { Breadcrumbs } from "./breadcrumbs";
import { OperationsIndicator } from "./operations-indicator";

const sidebarKey = "xfactor-sidebar-collapsed";
const desktopViewport = "(min-width: 64rem)";

function readSidebarPreference() {
  try {
    return window.localStorage.getItem(sidebarKey) === "true";
  } catch {
    return false;
  }
}

export function AppShell() {
  const { state } = useAuth();
  return state.status === "authenticated" ? (
    <ShellFrame account={state.account} sessionId={state.sessionId} />
  ) : null;
}

function ShellFrame({ account, sessionId }: { account: AuthenticatedAccount; sessionId: string }) {
  const [collapsed, setCollapsed] = useState(readSidebarPreference);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [desktop, setDesktop] = useState(
    () => typeof window !== "undefined" && window.matchMedia(desktopViewport).matches,
  );
  const mainRef = useRef<HTMLElement>(null);
  const commandTriggerRef = useRef<HTMLButtonElement>(null);
  const collapsedFocus = useRef<HTMLButtonElement>(null);
  const expandedFocus = useRef<HTMLButtonElement>(null);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const navigatedInDrawer = useRef(false);
  const { pathname } = useLocation();
  const previousPath = useRef(pathname);
  const showCommandPalette = useCallback(() => setCommandOpen(true), []);
  useCommandPaletteShortcut(showCommandPalette, true);

  useEffect(() => {
    const media = window.matchMedia(desktopViewport);
    const onViewportChange = () => {
      setDesktop(media.matches);
      if (media.matches) setDrawerOpen(false);
    };
    media.addEventListener("change", onViewportChange);
    return () => media.removeEventListener("change", onViewportChange);
  }, []);

  useEffect(() => {
    if (previousPath.current !== pathname) mainRef.current?.focus({ preventScroll: true });
    previousPath.current = pathname;
  }, [pathname]);

  function changeSidebar(next: boolean) {
    setCollapsed(next);
    try {
      window.localStorage.setItem(sidebarKey, String(next));
    } catch {
      // The current layout remains usable with restricted browser storage.
    }
    requestAnimationFrame(() => {
      const target = next ? collapsedFocus.current : expandedFocus.current;
      (target ?? mainRef.current)?.focus();
    });
  }

  function toggleSidebar() {
    changeSidebar(!collapsed);
  }

  return (
    <div
      className="workspace-shell bg-background"
      data-sidebar={collapsed ? "collapsed" : "expanded"}
    >
      <a
        href="#main-content"
        className="sr-only z-60 rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <aside
        id="desktop-sidebar"
        className="sticky top-0 hidden h-dvh min-w-0 flex-col border-r border-border bg-sidebar lg:flex"
      >
        <AppSidebar
          account={account}
          collapsed={collapsed}
          collapseRef={expandedFocus}
          onCollapse={() => changeSidebar(true)}
        />
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 border-b border-border bg-shell-header">
          <div className="workspace-toolbar workspace-frame">
            <div className="workspace-toolbar-navigation">
              <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
                <SheetTrigger asChild>
                  <Button
                    ref={mobileTrigger}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Open navigation"
                    className="shrink-0 lg:hidden"
                  >
                    <Menu aria-hidden="true" />
                  </Button>
                </SheetTrigger>
                <SheetContent
                  side="left"
                  className="flex w-[min(19rem,88vw)] flex-col border-l-0 bg-sidebar p-0 lg:hidden"
                  closeClassName="top-3 grid size-10 place-items-center"
                  onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    const target =
                      navigatedInDrawer.current || window.matchMedia(desktopViewport).matches
                        ? mainRef.current
                        : mobileTrigger.current;
                    target?.focus();
                    navigatedInDrawer.current = false;
                  }}
                >
                  <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
                  <SheetDescription className="sr-only">
                    Choose a destination in X-Factor.
                  </SheetDescription>
                  <AppSidebar
                    account={account}
                    onNavigate={() => {
                      navigatedInDrawer.current = true;
                      setDrawerOpen(false);
                    }}
                  />
                </SheetContent>
              </Sheet>
              {collapsed && (
                <Button
                  ref={collapsedFocus}
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Expand sidebar"
                  aria-expanded="false"
                  aria-controls="desktop-sidebar"
                  onClick={() => changeSidebar(false)}
                  className="hidden shrink-0 text-muted-foreground lg:inline-flex"
                >
                  <PanelLeftOpen aria-hidden="true" />
                </Button>
              )}
            </div>
            <Breadcrumbs />
            <div className="workspace-toolbar-actions flex shrink-0 items-center justify-end gap-1 sm:gap-2">
              <Button
                ref={commandTriggerRef}
                type="button"
                variant="ghost"
                aria-label="Search actions and navigation"
                aria-keyshortcuts="Control+K Meta+K"
                title={`Search actions and navigation (${commandShortcutLabel()})`}
                onClick={showCommandPalette}
                className="size-10 shrink-0 gap-2 px-0 text-muted-foreground sm:min-h-8 sm:h-8 sm:w-auto sm:rounded-lg sm:border sm:border-border sm:bg-muted/50 sm:px-2.5"
              >
                <Search aria-hidden="true" className="size-4" />
                <span className="hidden text-xs text-muted-foreground sm:inline">Search</span>
                <kbd className="hidden rounded border border-border bg-background px-1 py-0.5 text-[0.625rem] text-muted-foreground md:inline-flex">
                  {commandShortcutLabel()}
                </kbd>
              </Button>
              <NotificationCenter />
              <OperationsIndicator sessionId={sessionId} />
              <ThemeSwitcher compact />
              <span aria-hidden="true" className="hidden h-6 border-l border-border sm:block" />
              <AccountMenu account={account} />
            </div>
          </div>
        </header>
        <main id="main-content" ref={mainRef} tabIndex={-1} className="min-w-0 focus:outline-none">
          <Suspense
            fallback={
              <div className="workspace-frame py-8">
                <LoadingState label="Loading workspace page" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>
      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        account={account}
        canToggleSidebar={desktop}
        onToggleSidebar={toggleSidebar}
        returnFocusRef={commandTriggerRef}
      />
    </div>
  );
}
