import type { AuthenticatedRole } from "@/api/auth";
import {
  activeNavigationFor,
  roleLabels,
  type FeatureAvailability,
  type NavigationIcon,
  type NavigationGroup,
} from "@/components/layout/navigation";

export type CommandCategory = "Navigation" | "Appearance" | "Layout";
export type CommandDefinition = {
  id: string;
  label: string;
  description: string;
  keywords: readonly string[];
  category: CommandCategory;
  icon: NavigationIcon | "Sun" | "Moon" | "Monitor";
  availability: FeatureAvailability;
  requiredRoles: readonly AuthenticatedRole[];
  destination?: string;
  navigationGroup?: NavigationGroup;
  theme?: "light" | "dark" | "system";
  action?: "toggle-sidebar";
};

export function commandsFor(role: AuthenticatedRole, canToggleSidebar: boolean) {
  const navigationCommands: CommandDefinition[] = activeNavigationFor(role).map((entry) => ({
    id: `navigate:${entry.id}`,
    label: `Open ${entry.label}`,
    description: entry.description ?? `Go to ${entry.label}.`,
    keywords: [entry.label, entry.group, entry.breadcrumb, roleLabels[role], "go to"],
    category: "Navigation",
    icon: entry.icon,
    availability: entry.availability,
    requiredRoles: entry.roles,
    destination: entry.route,
    navigationGroup: entry.group,
  }));
  const appearanceCommands: CommandDefinition[] = [
    {
      id: "theme:light",
      label: "Switch to light theme",
      description: "Use the light appearance.",
      keywords: ["appearance", "theme", "day", "bright"],
      category: "Appearance",
      icon: "Sun",
      availability: "available",
      requiredRoles: ["CUSTOMER", "APPROVER", "ADMIN"],
      theme: "light",
    },
    {
      id: "theme:dark",
      label: "Switch to dark theme",
      description: "Use the dark appearance.",
      keywords: ["appearance", "theme", "night"],
      category: "Appearance",
      icon: "Moon",
      availability: "available",
      requiredRoles: ["CUSTOMER", "APPROVER", "ADMIN"],
      theme: "dark",
    },
    {
      id: "theme:system",
      label: "Use system appearance",
      description: "Match your device appearance preference.",
      keywords: ["appearance", "theme", "automatic", "device"],
      category: "Appearance",
      icon: "Monitor",
      availability: "available",
      requiredRoles: ["CUSTOMER", "APPROVER", "ADMIN"],
      theme: "system",
    },
  ];
  const layoutCommands: CommandDefinition[] = canToggleSidebar
    ? [
        {
          id: "layout:toggle-sidebar",
          label: "Toggle desktop sidebar",
          description: "Expand or collapse the desktop navigation sidebar.",
          keywords: ["navigation", "layout", "collapse", "expand"],
          category: "Layout",
          icon: "LayoutGrid",
          availability: "available",
          requiredRoles: ["CUSTOMER", "APPROVER", "ADMIN"],
          action: "toggle-sidebar",
        },
      ]
    : [];
  return [...navigationCommands, ...appearanceCommands, ...layoutCommands].filter(
    (command) => command.availability === "available" && command.requiredRoles.includes(role),
  );
}

export function searchCommands(commands: readonly CommandDefinition[], query: string) {
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return commands
    .map((command, index) => {
      const label = command.label.toLocaleLowerCase();
      const description = command.description.toLocaleLowerCase();
      const keywords = command.keywords.join(" ").toLocaleLowerCase();
      const haystack = `${label} ${description} ${keywords} ${command.category.toLocaleLowerCase()}`;
      if (!tokens.every((token) => haystack.includes(token))) return null;
      const score = tokens.reduce((total, token) => {
        if (label === token) return total;
        if (label.startsWith(token)) return total + 1;
        if (label.includes(token)) return total + 2;
        if (keywords.includes(token)) return total + 3;
        return total + 4;
      }, 0);
      return { command, score, index };
    })
    .filter((result): result is { command: CommandDefinition; score: number; index: number } =>
      Boolean(result),
    )
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map(({ command }) => command);
}

export function safeCommandDestination(destination: string | undefined): string | null {
  if (
    !destination ||
    !destination.startsWith("/") ||
    destination.startsWith("//") ||
    destination.includes("\\") ||
    destination.includes("\u0000")
  ) {
    return null;
  }
  return destination;
}
