import type { FeatureKey } from "@/lib/entitlements/features";

export type CoupleNavItem = {
  href: string;
  icon: string;
  label: string;
  title: string;
  subtitle: string;
  /** false marks a section that exists in the approved design but has no
   * data layer yet — it renders a "Coming soon" placeholder rather than
   * being hidden, so the sidebar matches the design and the gap stays
   * visible. Mirrors the venue panel's own `ready` convention. */
  ready: boolean;
  /** The entitlements feature this section is gated on, if any (admin
   * dashboard spec §4.4). Undefined means the section is never locked. */
  feature?: FeatureKey;
  /** Groups the sidebar into labelled sections (Почетна, Известувања and
   * Услуги stay ungrouped at the top; Поддршка is the card at the bottom). Undefined renders with no group label. */
  group?: "steps" | "other";
  /** The item's number in the organisation steps (1–10), shown in the sidebar. */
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
    { href: "/couple", icon: "home", label: "Почетна", title: "ПОЧЕТНА", subtitle: "Преглед на вашиот настан", ready: true },
    { href: "/couple/notifications", icon: "bell", label: "Известувања", title: "ИЗВЕСТУВАЊА", subtitle: "Промени од салата и одговори од гости", ready: true, dot: dots.notifications },
    { href: "/couple/partners", icon: "case", label: "Услуги за настанот", title: "УСЛУГИ ЗА НАСТАНОТ", subtitle: "Проверени соработници за вашиот настан", ready: true },
    // The venue's menus: outside the organisation steps.
    { href: "/couple/menu", icon: "menu", label: "Мени", title: "МЕНИ", subtitle: "Изберете го вашето мени", ready: true, dot: dots.menu },
    // The ten organisation steps of the approved design, numbered as on Почетна
    // (lib/couple/home-steps.ts). Steps 3 and 5 are panels on the Гости page.
    { href: "/couple/agenda", icon: "cal-dot", label: "Агенда", title: "АГЕНДА", subtitle: "Вашиот ден и каде се случува", ready: true, feature: "agenda" as const, group: steps, step: 1 },
    { href: "/couple/invitation", icon: "heart", label: "Покана", title: "ПОКАНА", subtitle: "Создадете и споделете ја вашата покана", ready: true, feature: "invitation" as const, group: steps, step: 2 },
    { href: "/couple/guests#co-organizers", icon: "users", label: "Ко-организатори", title: "ГОСТИ", subtitle: "Список на гости и потврди", ready: true, feature: "co_organizers" as const, group: steps, step: 3 },
    // Project B §3: a mini-event has no seating editor; its step 4 is sending the invitations.
    ...(rooms.length > 0
      ? rooms.map((room) => ({
          href: `/couple/seating/${room.id}`,
          icon: "tables",
          label: rooms.length > 1 ? `Маси и покани — ${room.name}` : "Маси и покани",
          title: "РАСПОРЕД",
          subtitle: room.name,
          ready: true,
          feature: "seating" as const,
          group: steps,
          step: 4,
        }))
      : [{ href: "/couple/guests#invites", icon: "tables", label: "Испраќање покани", title: "ГОСТИ", subtitle: "Список на гости и потврди", ready: true, group: steps, step: 4 }]),
    { href: "/couple/guests#reminder", icon: "bell", label: "Потсетник", title: "ГОСТИ", subtitle: "Список на гости и потврди", ready: true, feature: "reminders" as const, group: steps, step: 5 },
    { href: "/couple/guests", icon: "users", label: "Гости и потврди", title: "ГОСТИ", subtitle: "Список на гости и потврди", ready: true, group: steps, step: 6, dot: dots.guests },
    { href: "/couple/greetings", icon: "gift", label: "Видео-честитки", title: "ЧЕСТИТКИ", subtitle: "Честитки од вашите гости", ready: true, feature: "guest_greetings" as const, group: steps, step: 7 },
    { href: "/couple/album", icon: "photo", label: "Фотографии", title: "АЛБУМ", subtitle: "Фотографии од вашите гости", ready: true, feature: "photo_album" as const, group: steps, step: 8 },
    { href: "/couple/checklist", icon: "check", label: "Планер", title: "ПЛАНЕР", subtitle: "Задачи за планирање на свадбата", ready: true, feature: "checklist" as const, group: steps, step: 9 },
    { href: "/couple/packages", icon: "chart", label: "Пакети", title: "ПАКЕТИ", subtitle: "Што вклучува секој пакет", ready: true, group: steps, step: 10 },
    { href: "/couple/budget", icon: "chart", label: "Буџет", title: "БУЏЕТ", subtitle: "Следете ги трошоците", ready: true, feature: "budget" as const, group: other, dot: dots.budget },
    { href: "/couple/notes", icon: "note", label: "Белешки", title: "БЕЛЕШКИ", subtitle: "Запишете било што, било кога", ready: true, feature: "notes" as const, group: other },
    // Group A task 7: never locked — downloads outlive a downgrade.
    { href: "/couple/download", icon: "book", label: "Преземи сè", title: "ПРЕЗЕМИ СÈ", subtitle: "Книга, табели и фотографии за вашиот компјутер", ready: true, group: other },
    // Group D 4b: the login's username and "Смени лозинка"; never locked.
    { href: "/couple/account", icon: "key", label: "Сметка", title: "СМЕТКА", subtitle: "Корисничко име и лозинка", ready: true, group: other },
    // Shown as the support card at the bottom of the sidebar, not as a link row.
    { href: "/couple/support", icon: "life", label: "Поддршка", title: "ПОДДРШКА", subtitle: "Пријавете проблем или прашање", ready: true },
  ];
}

export const COUPLE_NAV_GROUP_LABELS: Record<NonNullable<CoupleNavItem["group"]>, string> = {
  steps: "ЧЕКОРИ ЗА ОРГАНИЗАЦИЈА",
  other: "ДРУГО",
};

export const COUPLE_SUPPORT_HREF = "/couple/support";

/**
 * Longest-prefix match, so nested routes keep their parent nav item active.
 * "/couple" only matches exactly, otherwise it would win for every route.
 * Returns undefined for a route with no nav entry at all (e.g. /couple/packages,
 * reached from a locked section) — callers must not fall back to item[0], or
 * the sidebar highlights "Почетна" while the user is actually elsewhere.
 */
export function matchCoupleNavItem(pathname: string, items: CoupleNavItem[]): CoupleNavItem | undefined {
  const matches = items.filter((item) =>
    item.href === "/couple" ? pathname === "/couple" : pathname.startsWith(item.href)
  );
  return [...matches].sort((a, b) => b.href.length - a.href.length)[0];
}
