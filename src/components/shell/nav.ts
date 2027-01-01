import { Home, ShoppingBasket, Refrigerator, ListChecks, LineChart, type LucideIcon } from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon };

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Home", icon: Home },
  { href: "/groceries", label: "Groceries", icon: ShoppingBasket },
  { href: "/appliances", label: "Appliances", icon: Refrigerator },
  { href: "/shop", label: "Shopping", icon: ListChecks },
  { href: "/insights", label: "Insights", icon: LineChart },
];

/** Phone tab bar: two tabs, Capture in the middle, two tabs. Appliances lives in the header. */
export const PHONE_TABS_LEFT: NavItem[] = [NAV_ITEMS[0], NAV_ITEMS[1]];
export const PHONE_TABS_RIGHT: NavItem[] = [NAV_ITEMS[3], NAV_ITEMS[4]];
