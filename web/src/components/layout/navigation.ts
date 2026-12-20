import type { AuthenticatedRole } from "@/api/auth";

export type NavigationGroup =
  | "Workspace"
  | "My Records"
  | "Enterprise"
  | "Operations"
  | "Intelligence"
  | "Management"
  | "Preferences";
export type FeatureAvailability = "available" | "planned" | "restricted" | "unsupported";
export type NavigationIcon =
  | "BookOpen"
  | "Boxes"
  | "CircleHelp"
  | "ClipboardCheck"
  | "CreditCard"
  | "FileClock"
  | "Fingerprint"
  | "LayoutGrid"
  | "ListChecks"
  | "Package"
  | "ScanLine"
  | "Settings"
  | "ShoppingBag"
  | "Undo2"
  | "UserRound"
  | "UsersRound"
  | "WandSparkles";

export const roleLabels: Record<AuthenticatedRole, string> = {
  CUSTOMER: "Customer",
  APPROVER: "Approver",
  ADMIN: "Administrator",
};

export const roleWorkspaces: Record<
  AuthenticatedRole,
  { title: string; section: string; description: string; guidance: string }
> = {
  CUSTOMER: {
    title: "My workspace",
    section: "Customer workspace",
    description:
      "This workspace will bring together resolution requests and records linked to your account.",
    guidance:
      "Your resolution requests and personal records will appear here as those tools are introduced.",
  },
  APPROVER: {
    title: "Approval workspace",
    section: "Approver workspace",
    description:
      "This workspace will surface work assigned to your customer scopes and its evidence.",
    guidance: "Review pending approvals within your assigned customer scope.",
  },
  ADMIN: {
    title: "Operations workspace",
    section: "Administration",
    description: "This workspace will bring enterprise operations and permitted records together.",
    guidance: "Review enterprise operations and approvals within your administrative scope.",
  },
};

export type NavigationEntry = {
  id: string;
  label: string;
  route: string;
  icon: NavigationIcon;
  group: NavigationGroup;
  roles: readonly AuthenticatedRole[];
  availability: FeatureAvailability;
  description?: string;
  featuredFor?: readonly AuthenticatedRole[];
  breadcrumb: string;
};

const everyone = ["CUSTOMER", "APPROVER", "ADMIN"] as const;
const admins = ["ADMIN"] as const;
export const ordersPath = "/enterprise/orders";
export const approvalsPath = "/approvals";
export const financialPaths = {
  payments: "/enterprise/payments",
  refunds: "/enterprise/refunds",
} as const;
export type FinancialKind = keyof typeof financialPaths;
export const resourcePaths = {
  products: "/enterprise/products",
  inventory: "/enterprise/inventory",
  warehouses: "/enterprise/warehouses",
} as const;
export type ResourceKind = keyof typeof resourcePaths;

export const customerProfile: NavigationEntry = {
  id: "customer-profile",
  label: "Customer Profile",
  breadcrumb: "Customer Profile",
  route: "/enterprise/profile",
  icon: "UserRound",
  group: "My Records",
  roles: ["CUSTOMER"],
  availability: "available",
  description: "View your enterprise contact details.",
};

export const overview: NavigationEntry = {
  id: "overview",
  label: "My Overview",
  breadcrumb: "My Overview",
  route: "/",
  icon: "LayoutGrid",
  group: "Workspace",
  roles: everyone,
  availability: "available",
};

export const accountDetails: NavigationEntry = {
  id: "account",
  label: "My Account",
  breadcrumb: "Account details",
  route: "/account",
  icon: "UserRound",
  group: "Preferences",
  roles: everyone,
  availability: "available",
};

// These visibility rules mirror the audited route capabilities. Backend ownership
// and assigned-customer checks remain authoritative for every resource request.
export const navigationRegistry: readonly NavigationEntry[] = [
  overview,
  {
    id: "resolution",
    label: "New Resolution",
    breadcrumb: "New Resolution",
    route: "/resolution",
    icon: "WandSparkles",
    group: "Workspace",
    roles: ["CUSTOMER"],
    availability: "available",
    featuredFor: ["CUSTOMER"],
    description: "Submit a request for an operation on records in your account.",
  },
  {
    id: "requests",
    label: "My Execution History",
    breadcrumb: "My Execution History",
    route: "/requests",
    icon: "FileClock",
    group: "Workspace",
    roles: ["CUSTOMER"],
    availability: "available",
    featuredFor: ["CUSTOMER"],
    description: "Follow the status and outcome of your resolution requests.",
  },
  {
    id: "approval-queue",
    label: "Human Approval Center",
    breadcrumb: "Human Approval Center",
    route: approvalsPath,
    icon: "ClipboardCheck",
    group: "Management",
    roles: ["APPROVER"],
    availability: "available",
    featuredFor: ["APPROVER"],
    description: "Inspect pending approvals in your assigned customer scopes.",
  },
  {
    id: "execution-monitor",
    label: "Execution History",
    breadcrumb: "Execution History",
    route: "/executions",
    icon: "FileClock",
    group: "Operations",
    roles: admins,
    availability: "available",
    featuredFor: ["ADMIN"],
    description: "Review executions visible to your administrative account.",
  },
  {
    id: "assigned-customers",
    label: "Assigned Customers",
    breadcrumb: "Assigned Customers",
    route: "/enterprise/customers",
    icon: "UsersRound",
    group: "Enterprise",
    roles: ["APPROVER"],
    availability: "unsupported",
    description: "There is no endpoint for listing assigned customers.",
  },
  {
    id: "orders",
    label: "My Orders",
    breadcrumb: "My Orders",
    route: ordersPath,
    icon: "ShoppingBag",
    group: "My Records",
    roles: ["CUSTOMER"],
    availability: "available",
    description: "Review your orders and their line items.",
  },
  {
    id: "payments",
    label: "My Payments",
    breadcrumb: "My Payments",
    route: financialPaths.payments,
    icon: "CreditCard",
    group: "My Records",
    roles: ["CUSTOMER"],
    availability: "available",
    description: "Review payment records for your orders.",
  },
  {
    id: "refunds",
    label: "My Refunds",
    breadcrumb: "My Refunds",
    route: financialPaths.refunds,
    icon: "Undo2",
    group: "My Records",
    roles: ["CUSTOMER"],
    availability: "available",
    description: "Review refund records for your orders.",
  },
  {
    id: "scoped-orders",
    label: "Scoped Orders",
    breadcrumb: "Scoped Orders",
    route: ordersPath,
    icon: "ShoppingBag",
    group: "Enterprise",
    roles: ["APPROVER"],
    availability: "available",
    description: "Review orders in your assigned customer scopes.",
  },
  {
    id: "scoped-payments",
    label: "Scoped Payments",
    breadcrumb: "Scoped Payments",
    route: financialPaths.payments,
    icon: "CreditCard",
    group: "Enterprise",
    roles: ["APPROVER"],
    availability: "available",
    description: "Review payment records in your assigned customer scopes.",
  },
  {
    id: "scoped-refunds",
    label: "Scoped Refunds",
    breadcrumb: "Scoped Refunds",
    route: financialPaths.refunds,
    icon: "Undo2",
    group: "Enterprise",
    roles: ["APPROVER"],
    availability: "available",
    description: "Review refund records in your assigned customer scopes.",
  },
  {
    id: "scoped-executions",
    label: "Scoped Execution History",
    breadcrumb: "Scoped Execution History",
    route: "/executions",
    icon: "FileClock",
    group: "Operations",
    roles: ["APPROVER"],
    availability: "available",
    featuredFor: ["APPROVER"],
    description: "Review executions in your assigned customer scopes.",
  },
  {
    id: "enterprise-customers",
    label: "Customers",
    breadcrumb: "Customers",
    route: "/enterprise/customers",
    icon: "UsersRound",
    group: "Enterprise",
    roles: admins,
    availability: "unsupported",
    description: "No customer listing or search endpoint is available.",
  },
  {
    id: "enterprise-orders",
    label: "Orders",
    breadcrumb: "Orders",
    route: ordersPath,
    icon: "ShoppingBag",
    group: "Enterprise",
    roles: admins,
    availability: "available",
    description: "Review orders visible to your administrative account.",
  },
  {
    id: "products",
    label: "Products",
    breadcrumb: "Products",
    route: resourcePaths.products,
    icon: "Package",
    group: "Enterprise",
    roles: admins,
    availability: "available",
    description: "Inspect active products, SKU references and exact unit prices.",
  },
  {
    id: "inventory",
    label: "Inventory",
    breadcrumb: "Inventory",
    route: resourcePaths.inventory,
    icon: "ScanLine",
    group: "Enterprise",
    roles: admins,
    availability: "available",
    description: "Review available and reserved quantities by product and warehouse.",
  },
  {
    id: "warehouses",
    label: "Warehouses",
    breadcrumb: "Warehouses",
    route: resourcePaths.warehouses,
    icon: "Boxes",
    group: "Enterprise",
    roles: admins,
    availability: "available",
    description: "Inspect warehouse locations and find related inventory records.",
  },
  {
    id: "enterprise-payments",
    label: "Payments",
    breadcrumb: "Payments",
    route: financialPaths.payments,
    icon: "CreditCard",
    group: "Enterprise",
    roles: admins,
    availability: "available",
    description: "Review payment records across the enterprise.",
  },
  {
    id: "enterprise-refunds",
    label: "Refunds",
    breadcrumb: "Refunds",
    route: financialPaths.refunds,
    icon: "Undo2",
    group: "Enterprise",
    roles: admins,
    availability: "available",
    description: "Review refund records across the enterprise.",
  },
  {
    id: "policy",
    label: "Policy Intelligence",
    breadcrumb: "Policy Intelligence",
    route: "/policies",
    icon: "BookOpen",
    group: "Intelligence",
    roles: everyone,
    availability: "available",
    featuredFor: everyone,
    description: "Search the shared policy corpus and review source evidence.",
  },
  {
    id: "verification",
    label: "Verification Center",
    breadcrumb: "Verification Center",
    route: "/verification",
    icon: "Fingerprint",
    group: "Intelligence",
    roles: everyone,
    availability: "available",
    featuredFor: everyone,
    description: "Inspect recorded verification attempts for an authorized execution.",
  },
  {
    id: "audit",
    label: "Audit Center",
    breadcrumb: "Audit Center",
    route: "/audit",
    icon: "ListChecks",
    group: "Intelligence",
    roles: everyone,
    availability: "available",
    featuredFor: everyone,
    description: "Inspect recorded audit events for an authorized execution.",
  },
  {
    id: "approval-management",
    label: "Human Approval Center",
    breadcrumb: "Human Approval Center",
    route: approvalsPath,
    icon: "ClipboardCheck",
    group: "Management",
    roles: admins,
    availability: "available",
    featuredFor: ["ADMIN"],
    description: "Inspect and decide approvals available to your administrative account.",
  },
  customerProfile,
  accountDetails,
  {
    id: "settings",
    label: "Settings",
    breadcrumb: "Settings",
    route: "/settings",
    icon: "Settings",
    group: "Preferences",
    roles: everyone,
    availability: "available",
    description: "Review your account, appearance preference and service readiness.",
  },
  {
    id: "help",
    label: "Help",
    breadcrumb: "Help",
    route: "/help",
    icon: "CircleHelp",
    group: "Preferences",
    roles: everyone,
    availability: "available",
    description: "Read role-aware guidance for supported workspaces and outcomes.",
  },
  {
    id: "runtime",
    label: "Runtime Information",
    breadcrumb: "Runtime Information",
    route: "/runtime",
    icon: "Boxes",
    group: "Preferences",
    roles: admins,
    availability: "planned",
    featuredFor: ["ADMIN"],
    description: "Read non-secret runtime metadata from the existing API.",
  },
];

export function navigationFor(role: AuthenticatedRole): NavigationEntry[] {
  const roleOverview: Record<AuthenticatedRole, string> = {
    CUSTOMER: "My Overview",
    APPROVER: "Approval Overview",
    ADMIN: "Operations Overview",
  };
  return navigationRegistry
    .filter((entry) => entry.roles.includes(role))
    .map((entry) =>
      entry.id === "overview"
        ? { ...entry, label: roleOverview[role], breadcrumb: roleOverview[role] }
        : entry,
    );
}

export function activeNavigationFor(role: AuthenticatedRole): NavigationEntry[] {
  return navigationFor(role).filter((entry) => entry.availability === "available");
}

export const orderEntries = navigationRegistry.filter((entry) => entry.route === ordersPath);
export const approvalEntries = navigationRegistry.filter((entry) => entry.route === approvalsPath);
export const historyEntries = navigationRegistry.filter((entry) =>
  ["requests", "scoped-executions", "execution-monitor"].includes(entry.id),
);

export function historyDestination(role: AuthenticatedRole) {
  return historyEntries.find((entry) => entry.roles.includes(role));
}

export function approvalDestination(role: AuthenticatedRole) {
  return approvalEntries.find((entry) => entry.roles.includes(role));
}

export function resourceDestination(kind: ResourceKind) {
  return navigationRegistry.find((entry) => entry.route === resourcePaths[kind])!;
}

export function orderDestination(role: AuthenticatedRole) {
  return orderEntries.find((entry) => entry.roles.includes(role));
}

export function financialEntries(kind: FinancialKind) {
  return navigationRegistry.filter((entry) => entry.route === financialPaths[kind]);
}

export function financialDestination(kind: FinancialKind, role: AuthenticatedRole) {
  return financialEntries(kind).find((entry) => entry.roles.includes(role));
}

export function plannedFeaturesFor(role: AuthenticatedRole): NavigationEntry[] {
  return navigationFor(role).filter((entry) => entry.featuredFor?.includes(role));
}

export function protectedFeatureRoutes() {
  const routes = new Map<string, { roles: Set<AuthenticatedRole>; entries: NavigationEntry[] }>();
  for (const entry of navigationRegistry) {
    if (entry.availability === "available") continue;
    const current = routes.get(entry.route);
    if (current) {
      for (const role of entry.roles) current.roles.add(role);
      current.entries.push(entry);
    } else {
      routes.set(entry.route, { roles: new Set(entry.roles), entries: [entry] });
    }
  }
  return [...routes].map(([route, { roles, entries }]) => ({
    route,
    roles: [...roles],
    entries,
  }));
}
