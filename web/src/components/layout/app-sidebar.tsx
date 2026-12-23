import { ArrowUpRight, PanelLeftClose } from "lucide-react";
import type { Ref } from "react";
import { Link, NavLink } from "react-router";
import type { AuthenticatedAccount } from "@/api/auth";
import { BrandMark } from "@/components/shared/brand-mark";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AccountIcon } from "./account-menu";
import { accountDetails, activeNavigationFor, roleLabels, roleWorkspaces } from "./navigation";
import { navigationIcon } from "./navigation-icons";

export function AppSidebar({
  account,
  collapsed = false,
  onCollapse,
  collapseRef,
  onNavigate,
}: {
  account: AuthenticatedAccount;
  collapsed?: boolean;
  onCollapse?: () => void;
  collapseRef?: Ref<HTMLButtonElement>;
  onNavigate?: () => void;
}) {
  const entries = activeNavigationFor(account.role);
  const groups = [...new Set(entries.map(({ group }) => group))];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          "flex h-14 shrink-0 items-center border-b border-border",
          collapsed ? "justify-center" : "justify-between px-4",
        )}
      >
        <Link
          to="/"
          aria-label="X-Factor overview"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-2.5 rounded-md focus-visible:outline-2"
        >
          <BrandMark label={false} className="brand-tile" />
          {!collapsed && (
            <span className="min-w-0">
              <span className="block text-sm font-semibold tracking-tight">X-Factor</span>
              <span className="block text-[0.6875rem] text-muted-foreground">
                {roleWorkspaces[account.role].section}
              </span>
            </span>
          )}
        </Link>
        {onCollapse && !collapsed && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                ref={collapseRef}
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Collapse sidebar"
                aria-expanded="true"
                aria-controls="desktop-sidebar"
                onClick={onCollapse}
                className="shrink-0 text-muted-foreground"
              >
                <PanelLeftClose aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">Collapse sidebar</TooltipContent>
          </Tooltip>
        )}
      </div>

      <nav
        aria-label="Application"
        className={cn("flex-1 space-y-4 overflow-auto py-4", collapsed ? "px-2" : "px-3")}
      >
        {groups.map((group) => (
          <div key={group}>
            <p
              className={cn(
                "mb-2 px-3 text-[0.6875rem] font-semibold uppercase tracking-[0.13em] text-muted-foreground",
                collapsed && "sr-only",
              )}
            >
              {group}
            </p>
            <ul className="space-y-1">
              {entries
                .filter((entry) => entry.group === group)
                .map(({ id, route, label, icon }) => {
                  const Icon = navigationIcon(icon);
                  const link = (
                    <NavLink
                      end={route === "/"}
                      to={route}
                      aria-label={collapsed ? label : undefined}
                      onClick={onNavigate}
                      className={cn(
                        "shell-nav-item relative flex min-h-10 min-w-0 items-center gap-3 overflow-hidden rounded-md border border-transparent text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2",
                        collapsed ? "justify-center" : "px-3",
                      )}
                    >
                      <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" />
                      {!collapsed && <span className="min-w-0 truncate">{label}</span>}
                    </NavLink>
                  );
                  return (
                    <li key={id}>
                      {collapsed ? (
                        <Tooltip>
                          <TooltipTrigger asChild>{link}</TooltipTrigger>
                          <TooltipContent side="right">{label}</TooltipContent>
                        </Tooltip>
                      ) : (
                        link
                      )}
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-border p-2.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              to={accountDetails.route}
              onClick={onNavigate}
              aria-label={`Signed in as ${account.email}, ${roleLabels[account.role]}. View account details`}
              className={cn(
                "flex min-h-10 items-center gap-2.5 rounded-md hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2",
                collapsed ? "justify-center" : "px-2",
              )}
            >
              <AccountIcon />
              {!collapsed && (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{account.email}</span>
                    <span className="mt-0.5 block text-[0.6875rem] text-muted-foreground">
                      {roleLabels[account.role]}
                    </span>
                  </span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                </>
              )}
            </Link>
          </TooltipTrigger>
          {collapsed && (
            <TooltipContent side="right" className="max-w-60 break-all">
              {account.email} · {roleLabels[account.role]}
            </TooltipContent>
          )}
        </Tooltip>
      </div>
    </div>
  );
}
