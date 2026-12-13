// What the public invitation shows beyond names and date (A14): agenda,
// locations and menu. Pure, shared by the page and the tests.
import { todayIn } from "@/lib/date";

export interface ProgramItem {
  /** Only needed to ask for the item's photo (`/api/invite/<slug>/agenda/<id>/photo`). */
  id?: string;
  /** The item has a photo the viewer may see; the file's path never leaves the server. */
  photo?: boolean;
  time: string | null;
  title: string;
  /** 0156: the place (name, address, map link) the item takes place at. */
  location: string | null;
  address: string | null;
  map_url: string | null;
  /** 0211: 'restaurant' = every guest sees it; 'all_day' = only guests who are with the couple all day. */
  audience?: ProgramAudience;
}

export type ProgramAudience = "restaurant" | "all_day";
export type GuestAttendance = "all_day" | "restaurant_only";

/**
 * D4: the agenda items one guest may see. A personal link whose guest is
 * 'all_day' sees everything; a 'restaurant_only' guest, and the shared link
 * (`null`: nobody is known), only the 'restaurant' items. Closed by default:
 * an unknown attendance is treated as 'restaurant_only' and an unknown audience
 * is hidden. (A missing audience on a hand-built item is 'restaurant', the
 * column's default; loaded items always carry it.)
 */
export function programFor<T extends { audience?: ProgramAudience }>(items: T[], attendance: GuestAttendance | null | undefined): T[] {
  if (attendance === "all_day") return items;
  return items.filter((item) => (item.audience ?? "restaurant") === "restaurant");
}

export interface ProgramLocation {
  label: string;
  address: string | null;
  map_url: string | null;
}

/**
 * The "Локации" list guests see (0156): the distinct places of the agenda
 * items that have an address or a map link, in agenda order. A place that is
 * only a name stays under its item and isn't listed twice.
 */
export function placesOf(items: { location: string | null; address: string | null; map_url: string | null }[]): ProgramLocation[] {
  const seen = new Set<string>();
  const places: ProgramLocation[] = [];
  for (const item of items) {
    const address = item.address?.trim() || null;
    const mapUrl = item.map_url?.trim() || null;
    const label = item.location?.trim() || address;
    if (!label || (!address && !mapUrl)) continue;
    const key = `${label.toLowerCase()}|${(address ?? "").toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({ label, address, map_url: mapUrl });
  }
  return places;
}

/**
 * D4: the invitation as one guest may see it. The agenda is cut to the items
 * for that guest and "Локации" is rebuilt from what is left, so a hidden item's
 * address never leaves the server. `attendance` is null for the shared link.
 * Done on the server, before anything reaches a client component.
 */
export function invitationForGuest<T extends { agenda: ProgramItem[]; locations: ProgramLocation[] }>(
  invitation: T,
  attendance: GuestAttendance | null | undefined,
): T {
  const visible = programFor(invitation.agenda, attendance);
  // The client gets no audience: what is hidden must not be inferable from it.
  const agenda = visible.map((item) => {
    const rest = { ...item };
    delete rest.audience;
    return rest;
  });
  return { ...invitation, agenda, locations: placesOf(visible) };
}

/** The guest as the browser may see them: without which part of the day they attend. */
export function inviteeForClient<T extends { attendance?: GuestAttendance }>(invitee: T): Omit<T, "attendance"> {
  const rest = { ...invitee };
  delete rest.attendance;
  return rest;
}

export interface ProgramDish {
  course: "starter" | "main" | "dessert" | "other";
  name: string;
}

export const COURSE_ORDER: ProgramDish["course"][] = ["starter", "main", "dessert", "other"];
export const COURSE_LABELS: Record<ProgramDish["course"], string> = {
  starter: "Предјадење",
  main: "Главно јадење",
  dessert: "Десерт",
  other: "Друго",
};

/**
 * A map link that is safe on a public page: the couple's own link only when
 * it is http(s) (never javascript:, data:, protocol-relative…), else a Google
 * Maps search for the address, else nothing.
 */
export function mapsHref(location: { address: string | null; map_url: string | null }): string | null {
  const url = location.map_url?.trim();
  if (url && /^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href === url ? url : parsed.href;
    } catch {
      // not a URL: fall through to the address
    }
  }
  const address = location.address?.trim();
  return address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null;
}

/** Dishes in serving order, then by name. */
export function sortDishes(dishes: ProgramDish[]): ProgramDish[] {
  return [...dishes].sort((a, b) => COURSE_ORDER.indexOf(a.course) - COURSE_ORDER.indexOf(b.course) || a.name.localeCompare(b.name, "mk"));
}

export type DayCountdown = { kind: "days"; days: number } | { kind: "tomorrow" } | { kind: "today" } | { kind: "past" };

/** A19: days to the event by the Skopje calendar: "30", "10", then "tomorrow", "today". */
export function dayCountdown(eventDate: string, now: Date = new Date()): DayCountdown {
  const today = todayIn(undefined, now);
  const days = Math.round((Date.parse(`${eventDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { kind: "past" };
  if (days === 0) return { kind: "today" };
  if (days === 1) return { kind: "tomorrow" };
  return { kind: "days", days };
}
