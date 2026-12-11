// Printable guest list (couple-facing): one table per side for a wedding, one
// ungrouped table otherwise. Pure, like guest-csv.ts, so it is unit-tested
// without a database.
import type { Guest, GuestSide } from "@/lib/couple/guests";
import { STATUS_LABELS } from "@/lib/couple/guest-labels";
import { isGuestDone } from "@/lib/couple/guest-menus";
import { isManualGuest, seatSummary, type GuestSeatMap } from "@/lib/couple/guest-filters";

export interface PrintGuestRow {
  id: string;
  fullName: string;
  phone: string | null;
  partySize: number;
  childrenCount: number;
  status: string;
  menu: string;
  allergies: string | null;
  /** Table label(s) from the seating plan; "" when not seated. */
  table: string;
  /** Chair number(s); "" when not seated or no chair chosen. */
  seat: string;
  manual: boolean;
  /** 0211: attends only the restaurant part ("Само ресторан" mark). */
  restaurantOnly: boolean;
  /** The free-text group / family name; null when none. */
  group: string | null;
}

export interface PrintGuestGroup {
  label: string | null;
  rows: PrintGuestRow[];
  totalPeople: number;
}

/** The one menu's name for a single-menu event; "Класично 2, Посно 1" for a done guest with 2+; "Нема избрано мени" while unfinished; "" otherwise. */
export function menuSummary(guest: Guest, menus: readonly { id: string; name: string }[]): string {
  if (menus.length === 0 || guest.rsvp_status !== "confirmed") return "";
  const noMeal = (guest.no_meal_count ?? 0) > 0 ? `без оброк ${guest.no_meal_count}` : "";
  if (menus.length === 1) return [menus[0].name, noMeal].filter(Boolean).join(", ");
  if (!isGuestDone(guest, menus.map((m) => m.id))) return "Нема избрано мени";
  return [...menus.filter((m) => (guest.menu_counts[m.id] ?? 0) > 0).map((m) => `${m.name} ${guest.menu_counts[m.id]}`), noMeal].filter(Boolean).join(", ");
}

function toRow(guest: Guest, menus: readonly { id: string; name: string }[], seatMap: GuestSeatMap): PrintGuestRow {
  const seat = seatSummary(seatMap[guest.id]);
  return {
    id: guest.id,
    fullName: guest.full_name,
    phone: guest.phone,
    partySize: guest.party_size,
    childrenCount: guest.children_count,
    status: STATUS_LABELS[guest.rsvp_status] ?? guest.rsvp_status,
    menu: menuSummary(guest, menus),
    allergies: guest.allergies,
    table: seat.table,
    seat: seat.seat,
    manual: isManualGuest(guest),
    restaurantOnly: guest.attendance === "restaurant_only",
    group: guest.group_name ?? null,
  };
}

/** Same group_name next to each other (natural order, guests with no group last); otherwise the list's own order. */
function adjacentByGroup(guests: readonly Guest[]): Guest[] {
  const first = new Map<string, number>();
  guests.forEach((g, i) => {
    if (g.group_name && !first.has(g.group_name)) first.set(g.group_name, i);
  });
  const names = [...first.keys()].sort((a, b) => a.localeCompare(b, "mk", { numeric: true }));
  const rank = new Map(names.map((n, i) => [n, i]));
  return guests
    .map((g, i) => ({ g, i }))
    .sort((a, b) => (a.g.group_name ? rank.get(a.g.group_name)! : names.length) - (b.g.group_name ? rank.get(b.g.group_name)! : names.length) || a.i - b.i)
    .map((x) => x.g);
}

function group(label: string | null, guests: readonly Guest[], menus: readonly { id: string; name: string }[], seatMap: GuestSeatMap): PrintGuestGroup {
  return { label, rows: adjacentByGroup(guests).map((g) => toRow(g, menus, seatMap)), totalPeople: guests.reduce((sum, g) => sum + g.party_size, 0) };
}

/**
 * Wedding: "Страна на невестата" and "Страна на младоженецот", then
 * "Заедничка" and "Недоделени" only when someone is on them (a guest never
 * vanishes: any value that is none of the known sides lands in "Недоделени"). Any other event type: one
 * ungrouped list (label null).
 */
export function buildPrintGuestGroups(
  guests: readonly Guest[],
  menus: readonly { id: string; name: string }[],
  isWedding: boolean,
  seatMap: GuestSeatMap = {},
): PrintGuestGroup[] {
  if (!isWedding) return [group(null, guests, menus, seatMap)];
  const bySide = (side: GuestSide) => guests.filter((g) => g.side === side);
  const groups = [group("Страна на невестата", bySide("bride"), menus, seatMap), group("Страна на младоженецот", bySide("groom"), menus, seatMap)];
  const shared = bySide("shared");
  if (shared.length > 0) groups.push(group("Заедничка", shared, menus, seatMap));
  const unassigned = guests.filter((g) => g.side !== "bride" && g.side !== "groom" && g.side !== "shared");
  if (unassigned.length > 0) groups.push(group("Недоделени", unassigned, menus, seatMap));
  return groups;
}
