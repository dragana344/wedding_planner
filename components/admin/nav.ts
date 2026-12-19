export type AdminNavItem = {
  href: string;
  icon: string;
  label: string;
  /** Which sidebar count (AdminBadgeCounts) shows next to it. */
  badge?: "inbox" | "tasks" | "overdue";
};

export const ADMIN_NAV: AdminNavItem[] = [
  { href: "/admin", icon: "home", label: "Преглед" },
  // The badge: venues whose paid-until date has passed (decision 1, 0205).
  { href: "/admin/venues", icon: "tables", label: "Локали", badge: "overdue" },
  { href: "/admin/events", icon: "cal-dot", label: "Настани" },
  { href: "/admin/plans", icon: "chart", label: "Нивоа" },
  { href: "/admin/pricing", icon: "gift", label: "Ценовник" },
  { href: "/admin/vendors", icon: "case", label: "Соработници" },
  // Public contact form + venue/couple tickets, in one inbox.
  { href: "/admin/messages", icon: "msg", label: "Пораки и барања", badge: "inbox" },
  // Internal tasks between admins.
  { href: "/admin/support", icon: "help", label: "Интерни задачи", badge: "tasks" },
  { href: "/admin/audit", icon: "book", label: "Дневник на акции" },
  { href: "/admin/admins", icon: "shield", label: "Администратори" },
  { href: "/admin/system", icon: "life", label: "Систем" },
];

// Longest-prefix match, mirroring components/venue/shell/nav.ts's
// matchNavItem: "/admin" only matches exactly, otherwise it would win for
// every route in the panel.
export function matchAdminNav(pathname: string): AdminNavItem {
  return (
    [...ADMIN_NAV]
      .sort((a, b) => b.href.length - a.href.length)
      .find((item) => (item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href))) ??
    ADMIN_NAV[0]
  );
}
