import {
  BookOpen,
  Boxes,
  CircleHelp,
  ClipboardCheck,
  CreditCard,
  FileClock,
  Fingerprint,
  LayoutGrid,
  ListChecks,
  Package,
  ScanLine,
  Settings,
  ShoppingBag,
  Undo2,
  UserRound,
  UsersRound,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import type { AuthenticatedRole } from "@/api/auth";

export const roleLabels: Record<AuthenticatedRole, string> = {
  CUSTOMER: "Customer",
  APPROVER: "Approver",
  ADMIN: "Administrator",
};

type NavigationEntry = {
  id: string;
  label: string;
  route: string;
  icon: LucideIcon;
  group: "Workspace" | "Enterprise" | "Intelligence" | "Management" | "Account";
  roles: readonly AuthenticatedRole[];
  availability: "available" | "planned";
  description?: string;
  featuredFor?: readonly AuthenticatedRole[];
};

const everyone = ["CUSTOMER", "APPROVER", "ADMIN"] as const;
const reviewers = ["APPROVER", "ADMIN"] as const;

export const overview = {
  id: "overview",
  label: "Overview",
  route: "/",
  icon: LayoutGrid,
  group: "Workspace",
  roles: everyone,
  availability: "available",
} satisfies NavigationEntry;

export const accountDetails = {
  id: "account",
  label: "Account details",
  route: "/account",
  icon: UserRound,
  group: "Account",
  roles: everyone,
  availability: "available",
} satisfies NavigationEntry;

// Planned destinations have no route or API wiring. Role visibility follows the F0
// contract audit, with global catalog/inventory held back for customer review in F5.0.
const navigation: readonly NavigationEntry[] = [
  overview,
  accountDetails,
  {
    id: "resolution",
    label: "Resolution Workspace",
    route: "/resolution",
    icon: WandSparkles,
    group: "Workspace",
    roles: ["CUSTOMER"],
    availability: "planned",
    featuredFor: ["CUSTOMER"],
    description: "Submit a request and follow it through to a resolution.",
  },
  {
    id: "approvals",
    label: "Approval Center",
    route: "/approvals",
    icon: ClipboardCheck,
    group: "Management",
    roles: reviewers,
    availability: "planned",
    featuredFor: reviewers,
    description: "Review proposed actions and their supporting evidence.",
  },
  {
    id: "history",
    label: "Execution History",
    route: "/executions",
    icon: FileClock,
    group: "Workspace",
    roles: everyone,
    availability: "planned",
    featuredFor: everyone,
    description: "Trace decisions and outcomes within your account’s access.",
  },
  {
    id: "policy",
    label: "Policy Intelligence",
    route: "/policies",
    icon: BookOpen,
    group: "Intelligence",
    roles: everyone,
    availability: "planned",
    featuredFor: everyone,
    description: "Find policy guidance and inspect the sources behind it.",
  },
  {
    id: "enterprise",
    label: "Enterprise Explorer",
    route: "/enterprise",
    icon: Boxes,
    group: "Enterprise",
    roles: everyone,
    availability: "planned",
  },
  {
    id: "customers",
    label: "Customers",
    route: "/enterprise/customers",
    icon: UsersRound,
    group: "Enterprise",
    roles: ["CUSTOMER"],
    availability: "planned",
    description: "Your own linked customer profile.",
  },
  {
    id: "orders",
    label: "Orders",
    route: "/enterprise/orders",
    icon: ShoppingBag,
    group: "Enterprise",
    roles: everyone,
    availability: "planned",
  },
  {
    id: "products",
    label: "Products",
    route: "/enterprise/products",
    icon: Package,
    group: "Enterprise",
    roles: reviewers,
    availability: "planned",
  },
  {
    id: "inventory",
    label: "Inventory",
    route: "/enterprise/inventory",
    icon: ScanLine,
    group: "Enterprise",
    roles: reviewers,
    availability: "planned",
  },
  {
    id: "payments",
    label: "Payments",
    route: "/enterprise/payments",
    icon: CreditCard,
    group: "Enterprise",
    roles: everyone,
    availability: "planned",
  },
  {
    id: "refunds",
    label: "Refunds",
    route: "/enterprise/refunds",
    icon: Undo2,
    group: "Enterprise",
    roles: everyone,
    availability: "planned",
  },
  {
    id: "verification",
    label: "Verification",
    route: "/verification",
    icon: Fingerprint,
    group: "Intelligence",
    roles: everyone,
    availability: "planned",
  },
  {
    id: "audit",
    label: "Audit",
    route: "/audit",
    icon: ListChecks,
    group: "Intelligence",
    roles: everyone,
    availability: "planned",
  },
  {
    id: "settings",
    label: "Settings",
    route: "/settings",
    icon: Settings,
    group: "Management",
    roles: everyone,
    availability: "planned",
  },
  {
    id: "help",
    label: "Help",
    route: "/help",
    icon: CircleHelp,
    group: "Management",
    roles: everyone,
    availability: "planned",
  },
];

export function navigationFor(role: AuthenticatedRole) {
  return navigation.filter((entry) => entry.roles.includes(role));
}
