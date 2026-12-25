import type { FeatureKey } from "@/lib/entitlements/features";

export type CoupleNavItem = {
  href: string;
  icon: string;
  label: string;
  /** false marks a section that exists in the approved design but has no
   * data layer yet — it renders a "Coming soon" placeholder rather than
   * being hidden, so the sidebar matches the design and the gap stays
   * visible. Mirrors the venue panel's own `ready` convention. */
  ready: boolean;
  /** The entitlements feature this section is gated on, if any (admin
   * dashboard spec §4.4). Undefined means the section is never locked. */
  feature?: FeatureKey;
  /** What the notice says at a locked step that shares its page with others:
   * only the step is missing there, the rest of the page is not locked. */
  lockedMessage?: string;
  /** Groups the sidebar into labelled sections (Почетна, Известувања and
   * Услуги stay ungrouped at the top; Поддршка stands at the bottom). Undefined renders with no group label. */
  group?: "steps" | "other";
  /** The item's number in the organisation steps (1–9), shown in the sidebar. */
  step?: number;
  /** Something in this section is new to the couple (unseen venue changes, new guest replies). */
  dot?: boolean;
};

/** Which nav sections carry a dot. */
export type CoupleNavDots = { menu?: boolean; guests?: boolean; budget?: boolean; notifications?: boolean };

/**
 * Seating gets one nav entry per room the event is assigned to — everything
 * else is a fixed section, mirroring the venue panel's sidebar shape.
 */
export function buildCoupleNavItems(rooms: { id: string; name: string }[], dots: CoupleNavDots = {}): CoupleNavItem[] {
  const steps = "steps" as const;
  const other = "other" as const;
  return [
    { href: "/couple", icon: "home", label: "Почетна", ready: true },
    { href: "/couple/notifications", icon: "bell", label: "Известувања", ready: true, dot: dots.notifications },
    { href: "/couple/partners", icon: "case", label: "Услуги за настанот", ready: true },
    // The venue's menus: outside the organisation steps.
    { href: "/couple/menu", icon: "menu", label: "Мени", ready: true, dot: dots.menu },
    // The nine organisation steps of the approved design, numbered as on Почетна
    // (lib/couple/home-steps.ts). Steps 4 (mini-event) and 5 are panels on the Гости page.
    { href: "/couple/agenda", icon: "cal-dot", label: "Агенда", ready: true, feature: "agenda" as const, group: steps, step: 1 },
    { href: "/couple/invitation", icon: "heart", label: "Покана", ready: true, feature: "invitation" as const, group: steps, step: 2 },
    { href: "/couple/guests", icon: "users", label: "Гости и потврди", ready: true, group: steps, step: 3, dot: dots.guests },
    // Project B §3: a mini-event has no seating editor; its step 4 is sending the invitations.
    ...(rooms.length > 0
      ? rooms.map((room) => ({
          href: `/couple/seating/${room.id}`,
          icon: "tables",
          label: rooms.length > 1 ? `Маси и покани: ${room.name}` : "Маси и покани",
          ready: true,
          feature: "seating" as const,
          group: steps,
          step: 4,
        }))
      : [{ href: "/couple/guests#invites", icon: "mail", label: "Испраќање покани", ready: true, feature: "personal_invite_links" as const, lockedMessage: "Испраќањето на поканите не е вклучено во вашиот пакет.", group: steps, step: 4 }]),
    { href: "/couple/guests#reminder", icon: "bell", label: "Потсетник", ready: true, feature: "reminders" as const, lockedMessage: "Потсетникот не е вклучен во вашиот пакет.", group: steps, step: 5 },
    { href: "/couple/greetings", icon: "gift", label: "Видео-честитки", ready: true, feature: "guest_greetings" as const, group: steps, step: 6 },
    { href: "/couple/album", icon: "photo", label: "Фотографии", ready: true, feature: "photo_album" as const, group: steps, step: 7 },
    { href: "/couple/checklist", icon: "check", label: "Чеклиста", ready: true, feature: "checklist" as const, group: steps, step: 8 },
    { href: "/couple/packages", icon: "chart", label: "Пакети", ready: true, group: steps, step: 9 },
    { href: "/couple/budget", icon: "chart", label: "Буџет", ready: true, feature: "budget" as const, group: other, dot: dots.budget },
    { href: "/couple/notes", icon: "note", label: "Белешки", ready: true, feature: "notes" as const, group: other },
    // Group A task 7: never locked — downloads outlive a downgrade.
    { href: "/couple/download", icon: "book", label: "Преземи сè", ready: true, group: other },
    // Group D 4b: the login's username and "Смени лозинка"; never locked.
    { href: "/couple/account", icon: "key", label: "Сметка", ready: true, group: other },
    // Shown at the bottom of the sidebar, under the list.
    { href: "/couple/support", icon: "life", label: "Поддршка", ready: true },
  ];
}

export const COUPLE_NAV_GROUP_LABELS: Record<NonNullable<CoupleNavItem["group"]>, string> = {
  steps: "Чекори за организација",
  other: "Друго",
};

export const COUPLE_SUPPORT_HREF = "/couple/support";

/**
 * Longest-prefix match, so nested routes keep their parent nav item active.
 * "/couple" only matches exactly, otherwise it would win for every route.
 * Returns undefined for a route with no nav entry at all (e.g. /couple/packages,
 * reached from a locked section) — callers must not fall back to item[0], or
 * the sidebar highlights "Почетна" while the user is actually elsewhere.
 * An entry with a #hash (#reminder, #invites on Гости) is active only while the address
 * carries that hash; otherwise the page's own entry is.
 */
export function matchCoupleNavItem(pathname: string, items: CoupleNavItem[], hash = ""): CoupleNavItem | undefined {
  const exact = hash ? items.find((item) => item.href === pathname + hash) : undefined;
  if (exact) return exact;
  const matches = items.filter((item) =>
    item.href.includes("#") ? false : item.href === "/couple" ? pathname === "/couple" : pathname === item.href || pathname.startsWith(`${item.href}/`)
  );
  return [...matches].sort((a, b) => b.href.length - a.href.length)[0];
}
