import type { FeatureKey } from "@/lib/entitlements/features";
import { TABLE_RESERVATIONS_ENABLED } from "@/lib/venue/demo-scope";

/*
 * Venue panel navigation, mirroring the Diamond design prototype's sidebar.
 *
 * `ready: false` marks sections that exist in the approved design but have no
 * data layer yet — they render a styled "Наскоро" placeholder rather than being
 * hidden, so the panel matches the design and the gap stays visible.
 */
export type NavItem = {
  href: string;
  /** Extra path prefixes that should also count as this item's section, for
   * routes nested outside the item's own href (e.g. a room's floor-plan
   * editor lives at /venue/rooms/[id]/floor-plan, not under /venue/tables). */
  matchPrefixes?: string[];
  icon: string;
  label: string;
  title: string;
  subtitle: string;
  ready: boolean;
  /** The entitlements feature this section is gated on, if any (admin
   * dashboard spec §4.4). Undefined means the section is never locked. */
  feature?: FeatureKey;
  /** What the notice says where the page shows nothing without the feature
   * (LockedBanner). Undefined means its data stays readable. */
  lockedMessage?: string;
  /** Hides this item from the sidebar entirely unless the current session
   * is elevated: "manager" needs any elevated manager or the owner,
   * "owner" needs the owner specifically. Undefined means always shown. */
  requiresElevation?: "manager" | "owner";
};

export const NAV_ITEMS: NavItem[] = [
  {
    href: "/venue",
    icon: "home",
    label: "Контролна табла",
    title: "Контролна табла",
    subtitle: "Преглед на вашиот локал денес",
    ready: true,
  },
  {
    href: "/venue/reservations",
    icon: "book",
    label: "Резервации",
    title: "Резервации",
    subtitle: TABLE_RESERVATIONS_ENABLED ? "Резервирајте маси и управувајте со сите резервации" : "Секојдневни резервации на маси: наскоро",
    ready: TABLE_RESERVATIONS_ENABLED,
    feature: "reservations",
  },
  {
    href: "/venue/calendar",
    icon: "cal",
    label: "Календар",
    title: "Календар",
    subtitle: TABLE_RESERVATIONS_ENABLED ? "Преглед и управување со сите настани и резервации" : "Преглед и управување со сите настани",
    ready: true,
  },
  {
    href: "/venue/events",
    icon: "cal-dot",
    label: "Настани",
    title: "Настани",
    subtitle: "Управувајте со вашите настани и прослави",
    ready: true,
  },
  {
    href: "/venue/clients",
    icon: "user",
    label: "Клиенти",
    title: "Клиенти",
    subtitle: "Сите клиенти и организатори",
    ready: true,
    requiresElevation: "manager",
  },
  {
    href: "/venue/menus",
    icon: "menu",
    label: "Мени и пакети",
    title: "Мени и пакети",
    subtitle: "Менија, јадења и пакети што ги нудите",
    ready: true,
  },
  {
    href: "/venue/tables",
    matchPrefixes: ["/venue/rooms"],
    icon: "tables",
    label: "Распоред на маси",
    title: "Распоред на маси",
    subtitle: "Простории, инвентар на маси и планови на сала",
    ready: true,
  },
  {
    href: "/venue/notifications",
    icon: "mega",
    label: "Известувања",
    title: "Известувања",
    subtitle: "Преглед на сите активности и промени",
    ready: true,
  },
  {
    href: "/venue/support",
    icon: "life",
    label: "Поддршка",
    title: "Поддршка",
    subtitle: "Помош и контакт со поддршка",
    ready: true,
  },
  {
    href: "/venue/settings",
    icon: "gear",
    label: "Поставки",
    title: "Поставки",
    subtitle: "Профил на локалот и поставки",
    ready: true,
    requiresElevation: "owner",
  },
  {
    href: "/venue/reports",
    icon: "chart",
    label: "Извештаи",
    title: "Извештаи",
    subtitle: "Аналитика и извештаи за работењето",
    ready: true,
    feature: "reports",
    lockedMessage: "Извештаите не се вклучени во вашиот пакет.",
    requiresElevation: "manager",
  },
];

/**
 * Longest-prefix match, so nested routes (/venue/events/new) keep their parent
 * nav item active. "/venue" only matches exactly, otherwise it would win for
 * every route in the panel.
 */
export function matchNavItem(pathname: string): NavItem {
  const prefixesOf = (item: NavItem) => [item.href, ...(item.matchPrefixes ?? [])];
  const matches = NAV_ITEMS.filter((item) =>
    prefixesOf(item).some((prefix) => (prefix === "/venue" ? pathname === "/venue" : pathname.startsWith(prefix))),
  );
  const longestMatchLength = (item: NavItem) =>
    Math.max(...prefixesOf(item).filter((prefix) => pathname.startsWith(prefix)).map((p) => p.length));
  return (
    matches.sort((a, b) => longestMatchLength(b) - longestMatchLength(a))[0] ??
    NAV_ITEMS[0]
  );
}
