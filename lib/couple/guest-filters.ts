// Guest list filters shared by the list, the print page and the Excel export
// (pack D). Pure (no server-only imports): used client-side too.
import type { Guest, GuestSide } from "@/lib/couple/guests";

/** One seat a guest holds: the table's label and the chair number. */
export interface GuestSeatEntry {
  table: string;
  seat: number | null;
}

/** Seats by guest id; a guest with no entry is not seated. */
export type GuestSeatMap = Record<string, GuestSeatEntry[] | undefined>;

// ---------------------------------------------------------------------------
// The list's own filters (combinable with the status/menu/invite filters and
// the side tabs).

/** "Рачно додадени / Дигитални". */
export type OriginFilter = "" | "manual" | "digital";
/** "Маса/седиште": any table, none, or one table by its label ("table:<label>"). */
export type SeatFilter = "" | "seated" | "unseated" | `table:${string}`;

export const ORIGIN_OPTIONS: { value: Exclude<OriginFilter, "">; label: string }[] = [
  { value: "manual", label: "Рачно додадени" },
  { value: "digital", label: "Дигитални" },
];

export function isManualGuest(guest: Pick<Guest, "added_manually">): boolean {
  return guest.added_manually === true;
}

export function matchesOrigin(guest: Pick<Guest, "added_manually">, filter: OriginFilter): boolean {
  if (!filter) return true;
  return (filter === "manual") === isManualGuest(guest);
}

export function matchesSeat(seats: readonly GuestSeatEntry[] | undefined, filter: SeatFilter): boolean {
  if (!filter) return true;
  const has = (seats?.length ?? 0) > 0;
  if (filter === "seated") return has;
  if (filter === "unseated") return !has;
  const label = filter.slice("table:".length);
  return (seats ?? []).some((s) => s.table === label);
}

function naturalMk(a: string, b: string): number {
  return a.localeCompare(b, "mk", { numeric: true });
}

/** The distinct, non-empty group / family names in use (exact, case-sensitive), in natural order. */
export function groupNames(guests: readonly Pick<Guest, "group_name">[]): string[] {
  const names = new Set<string>();
  for (const g of guests) if (g.group_name) names.add(g.group_name);
  return [...names].sort(naturalMk);
}

/** The group filter's "no group" value: a stored name is trimmed, so the leading space can never collide with one. */
export const NO_GROUP = " none";

/** The list's group filter: "" = everyone, NO_GROUP = guests with no group, otherwise one group by its exact name. */
export function matchesGroup(guest: Pick<Guest, "group_name">, filter: string): boolean {
  if (!filter) return true;
  if (filter === NO_GROUP) return !guest.group_name;
  return guest.group_name === filter;
}

/** The distinct table labels in use, in natural order ("Маса 2" before "Маса 10"). */
export function tableLabels(seatMap: GuestSeatMap): string[] {
  const labels = new Set<string>();
  for (const entries of Object.values(seatMap)) for (const e of entries ?? []) labels.add(e.table);
  return [...labels].sort((a, b) => a.localeCompare(b, "mk", { numeric: true }));
}

/** "Маса 3" / "Маса 3, столче 2"; with several seats, the table once and the chairs listed. */
export function seatSummary(seats: readonly GuestSeatEntry[] | undefined): { table: string; seat: string } {
  const list = seats ?? [];
  const tables = [...new Set(list.map((s) => s.table))];
  const chairs = list.flatMap((s) => (s.seat === null ? [] : [String(s.seat)]));
  return { table: tables.join(", "), seat: chairs.join(", ") };
}

// ---------------------------------------------------------------------------
// The export / print filter: one choice out of a fixed set.

export type ExportFilter =
  | { kind: "all" }
  | { kind: "confirmed" }
  | { kind: "waiting" }
  | { kind: "declined" }
  | { kind: "manual" }
  | { kind: "side"; side: GuestSide }
  | { kind: "table"; table: string }
  | { kind: "group"; group: string };

/** The choices for the "by table" part are loaded from the seating plan. */
export const EXPORT_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: "all", label: "Сите гости" },
  { value: "confirmed", label: "Само потврдени" },
  { value: "waiting", label: "Во исчекување / без одговор" },
  { value: "declined", label: "Нема да присуствуваат" },
  { value: "manual", label: "Само рачно додадени" },
  { value: "side:bride", label: "Страна на невестата" },
  { value: "side:groom", label: "Страна на младоженецот" },
  { value: "side:shared", label: "Заедничка страна" },
];

export const INVALID_EXPORT_FILTER_ERROR = "Непознат избор за извоз.";

const TABLE_FILTER_MAX = 200;
const GROUP_FILTER_MAX = 60;

/** Parses the `filter` query value ("all", "confirmed", …, "side:bride", "table:<label>"); null when it is none of them. */
export function parseExportFilter(value: string | null | undefined): ExportFilter | null {
  if (value === null || value === undefined || value === "") return { kind: "all" };
  switch (value) {
    case "all":
    case "confirmed":
    case "waiting":
    case "declined":
    case "manual":
      return { kind: value };
    case "side:bride":
      return { kind: "side", side: "bride" };
    case "side:groom":
      return { kind: "side", side: "groom" };
    case "side:shared":
      return { kind: "side", side: "shared" };
  }
  if (value.startsWith("table:")) {
    const table = value.slice("table:".length);
    return table.length > 0 && table.length <= TABLE_FILTER_MAX ? { kind: "table", table } : null;
  }
  if (value.startsWith("group:")) {
    const group = value.slice("group:".length);
    return group.length > 0 && group.length <= GROUP_FILTER_MAX ? { kind: "group", group } : null;
  }
  return null;
}

/** The filter as its query value (the inverse of `parseExportFilter`). */
export function exportFilterValue(filter: ExportFilter): string {
  if (filter.kind === "side") return `side:${filter.side}`;
  if (filter.kind === "table") return `table:${filter.table}`;
  if (filter.kind === "group") return `group:${filter.group}`;
  return filter.kind;
}

/** Everyone who is neither confirmed nor declined: waiting, invited, or "I'll answer later". */
export function isWaiting(guest: Pick<Guest, "rsvp_status">): boolean {
  return guest.rsvp_status === "pending" || guest.rsvp_status === "invited" || guest.rsvp_status === "later";
}

export function matchesExportFilter(guest: Guest, seats: readonly GuestSeatEntry[] | undefined, filter: ExportFilter): boolean {
  switch (filter.kind) {
    case "all":
      return true;
    case "confirmed":
      return guest.rsvp_status === "confirmed";
    case "waiting":
      return isWaiting(guest);
    case "declined":
      return guest.rsvp_status === "declined";
    case "manual":
      return isManualGuest(guest);
    case "side":
      return guest.side === filter.side;
    case "table":
      return matchesSeat(seats, `table:${filter.table}`);
    case "group":
      return guest.group_name === filter.group;
  }
}

/**
 * Applies the export filter — every export and print of the list goes through here.
 */
export function selectGuests(
  guests: readonly Guest[],
  seatMap: GuestSeatMap,
  filter: ExportFilter,
): Guest[] {
  return guests.filter((g) => matchesExportFilter(g, seatMap[g.id], filter));
}

/** A readable name for the filter, for the file's title row and the print header. */
export function exportFilterLabel(filter: ExportFilter): string {
  if (filter.kind === "table") return `Маса: ${filter.table}`;
  if (filter.kind === "group") return `Група: ${filter.group}`;
  const value = exportFilterValue(filter);
  return EXPORT_FILTER_OPTIONS.find((o) => o.value === value)?.label ?? "Сите гости";
}

/**
 * The export/print choices for this event: the fixed ones, the sides only for
 * a wedding, and one "Маса: …" per table in use.
 */
export function exportFilterOptions(
  seatMap: GuestSeatMap,
  opts: { isWedding: boolean; groups?: readonly string[] },
): { value: string; label: string }[] {
  const fixed = EXPORT_FILTER_OPTIONS.filter((o) => !o.value.startsWith("side:") || opts.isWedding);
  const groups = [...new Set(opts.groups ?? [])].filter((g) => g.length > 0 && g.length <= GROUP_FILTER_MAX).sort(naturalMk);
  return [
    ...fixed,
    ...tableLabels(seatMap).map((t) => ({ value: `table:${t}`, label: `Маса: ${t}` })),
    ...groups.map((g) => ({ value: `group:${g}`, label: `Група: ${g}` })),
  ];
}
