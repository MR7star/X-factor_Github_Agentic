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
import type { NavigationIcon } from "./navigation";

const icons: Record<NavigationIcon, LucideIcon> = {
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
};

export function navigationIcon(name: NavigationIcon): LucideIcon {
  return icons[name];
}
