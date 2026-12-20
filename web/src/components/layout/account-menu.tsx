import { ChevronDown, CircleHelp, LogOut, Settings, UserRound } from "lucide-react";
import { Link } from "react-router";
import type { AuthenticatedAccount } from "@/api/auth";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/features/auth/auth-context";
import { accountDetails, roleLabels } from "./navigation";

export function AccountIcon() {
  return (
    <span
      aria-hidden="true"
      className="grid size-8 shrink-0 place-items-center rounded-md border border-primary/20 bg-primary/10 text-primary"
    >
      <UserRound className="size-4" />
    </span>
  );
}

export function AccountMenu({ account }: { account: AuthenticatedAccount }) {
  const { logout } = useAuth();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" aria-label="Account menu" className="shrink-0 gap-1.5 px-1.5">
          <AccountIcon />
          <ChevronDown aria-hidden="true" className="hidden text-muted-foreground sm:block" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={12}
        className="w-64 max-w-[calc(100vw-1.5rem)]"
      >
        <div className="flex items-center gap-3 px-2.5 py-2.5">
          <AccountIcon />
          <div className="min-w-0">
            <p className="text-sm font-medium break-all">{account.email}</p>
            <p className="text-xs text-muted-foreground">{roleLabels[account.role]}</p>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="min-h-10 gap-2">
          <Link to={accountDetails.route}>
            <UserRound aria-hidden="true" className="size-4" />
            {accountDetails.label}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="min-h-10 gap-2">
          <Link to="/settings">
            <Settings aria-hidden="true" className="size-4" />
            Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="min-h-10 gap-2">
          <Link to="/help">
            <CircleHelp aria-hidden="true" className="size-4" />
            Help
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-10 gap-2" onSelect={() => void logout()}>
          <LogOut aria-hidden="true" className="size-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
