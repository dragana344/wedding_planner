import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventStatus, EventType } from "./events";
import { listRoomsWithSeatTotals } from "./rooms";
import { log } from "@/lib/log";

// Venue reports (B9; decision 5). Only the venue's own figures: what was
// contracted (total_price), what it has received (amount_paid, else the
// deposit — 0187) and what is still owed. The couple's budget is never read.
// Guests are each event's final number (venue_report_events, 0187): the
// latest sent menu numbers (their estimated part counted apart), else the
// confirmed guests, else the venue's estimate. Each event counts once in
// the totals; cancelled events are shown apart, with the deposit the venue
// kept. Deleted events stay in through their kept business record.

// The report reads every page of venue_report_events (the API returns at
// most this many rows per request); the ceiling is a guard, logged when hit.
const REPORT_PAGE_ROWS = 1000;
const REPORT_MAX_PAGES = 50;

export interface ReportFilters {
  /** YYYY-MM-DD, inclusive. Omitted means "no lower/upper bound" — the
   * default view is every event, not just the current year. */
  from?: string;
  to?: string;
  roomId?: string;
}

export type GuestSource = "numbers" | "confirmed" | "estimate";

export interface ReportEvent {
  id: string;
  event_date: string;
  event_type: EventType;
  status: EventStatus;
  room_ids: string[];
  /** Contracted (Договорено); null when not entered. */
  total_price: number | null;
  /** Received so far (Платено): amount_paid, else the deposit, else 0. */
  paid: number;
  /** The final guest number and where it came from; null when nothing is known. */
  guests: number | null;
  guests_source: GuestSource | null;
  /** Of `guests`: the estimated part of the sent numbers. */
  guests_estimated: number;
  /** A hard-deleted event, kept for the reports (0187). */
  deleted: boolean;
}

export interface ReportRoom {
  id: string;
  name: string;
  seatTotal: number;
}

export interface Money {
  contracted: number;
  paid: number;
  owed: number;
}

export interface ReportData {
  byMonth: ({ month: string; events: number; guests: number } & Money)[];
  byType: { type: EventType; count: number }[];
  byStatus: { status: EventStatus; count: number }[];
  /** An event in several halls is listed under each one: never summed into the totals. */
  byRoom: { roomId: string; roomName: string; events: number; seatCapacity: number; avgFill: number | null }[];
  totals: {
    /** Events that were not cancelled, each counted once (deleted ones included). */
    events: number;
    guests: number;
    /** Of `guests`: estimated parts of sent numbers. */
    guestsEstimated: number;
    /** How many events' guest numbers came from each source. */
    guestSources: Record<GuestSource, number>;
    /** Of `events`: deleted ones, kept from their record. */
    deleted: number;
  } & Money;
  cancelled: { count: number; keptDeposits: number };
}

function countBy<K extends string>(items: K[]): { key: K; count: number }[] {
  const map = new Map<K, number>();
  for (const k of items) map.set(k, (map.get(k) ?? 0) + 1);
  return Array.from(map, ([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
}

/** Still owed on one live event: contracted minus received, never below zero. */
export function owedFor(e: Pick<ReportEvent, "total_price" | "paid">): number {
  return Math.max(0, (e.total_price ?? 0) - e.paid);
}

/** Live events count their contract; a cancelled one only the deposit the venue kept. */
function addMoney(m: Money, e: ReportEvent): void {
  m.paid += e.paid;
  if (e.status === "cancelled") return;
  m.contracted += e.total_price ?? 0;
  m.owed += owedFor(e);
}

export function buildReport(events: ReportEvent[], rooms: ReportRoom[], f: ReportFilters): ReportData {
  const inRange = events.filter(
    (e) =>
      (!f.from || e.event_date >= f.from) &&
      (!f.to || e.event_date <= f.to) &&
      (!f.roomId || e.room_ids.includes(f.roomId)),
  );
  const live = inRange.filter((e) => e.status !== "cancelled");
  const cancelled = inRange.filter((e) => e.status === "cancelled");
  const seatsOf = new Map(rooms.map((r) => [r.id, r.seatTotal]));

  const months = new Map<string, ReportData["byMonth"][number]>();
  for (const e of inRange) {
    const month = e.event_date.slice(0, 7);
    const m = months.get(month) ?? { month, events: 0, guests: 0, contracted: 0, paid: 0, owed: 0 };
    if (e.status !== "cancelled") {
      m.events += 1;
      m.guests += e.guests ?? 0;
    }
    addMoney(m, e);
    months.set(month, m);
  }

  const byRoom = rooms
    .filter((r) => !f.roomId || r.id === f.roomId)
    .map((room) => {
      const here = live.filter((e) => e.room_ids.includes(room.id));
      const fills = here
        .filter((e) => e.guests != null)
        .map((e) => {
          const capacity = e.room_ids.reduce((sum, id) => sum + (seatsOf.get(id) ?? 0), 0);
          return capacity > 0 ? e.guests! / capacity : null;
        })
        .filter((v): v is number => v !== null);
      return {
        roomId: room.id,
        roomName: room.name,
        events: here.length,
        seatCapacity: room.seatTotal,
        avgFill: fills.length ? fills.reduce((a, b) => a + b, 0) / fills.length : null,
      };
    });

  const money: Money = { contracted: 0, paid: 0, owed: 0 };
  for (const e of inRange) addMoney(money, e);
  const guestSources: Record<GuestSource, number> = { numbers: 0, confirmed: 0, estimate: 0 };
  for (const e of live) if (e.guests_source) guestSources[e.guests_source] += 1;

  return {
    byMonth: Array.from(months.values()).sort((a, b) => a.month.localeCompare(b.month)),
    // Cancelled events are counted apart, so the types add up to the total.
    byType: countBy(live.map((e) => e.event_type)).map(({ key, count }) => ({ type: key, count })),
    byStatus: countBy(inRange.map((e) => e.status)).map(({ key, count }) => ({ status: key, count })),
    byRoom,
    totals: {
      events: live.length,
      guests: live.reduce((s, e) => s + (e.guests ?? 0), 0),
      guestsEstimated: live.reduce((s, e) => s + (e.guests_source === "numbers" ? e.guests_estimated : 0), 0),
      guestSources,
      deleted: live.filter((e) => e.deleted).length,
      ...money,
    },
    cancelled: { count: cancelled.length, keptDeposits: cancelled.reduce((s, e) => s + e.paid, 0) },
  };
}

type ReportRow = {
  id: string;
  event_date: string;
  event_type: string;
  status: string;
  room_ids: string[] | null;
  total_price: number | string | null;
  paid: number | string | null;
  guests: number | null;
  guests_source: string | null;
  guests_estimated: number | null;
  deleted: boolean;
};

export function toReportEvent(r: ReportRow): ReportEvent {
  return {
    id: r.id,
    event_date: r.event_date,
    event_type: r.event_type as EventType,
    status: r.status as EventStatus,
    room_ids: r.room_ids ?? [],
    total_price: r.total_price == null ? null : Number(r.total_price),
    paid: r.paid == null ? 0 : Number(r.paid),
    guests: r.guests,
    guests_source: (r.guests_source as GuestSource | null) ?? null,
    guests_estimated: r.guests_estimated ?? 0,
    deleted: r.deleted,
  };
}

/** Every report row of the venue in the period: every page, in date order. */
export async function listReportEvents(client: SupabaseClient, venueId: string, f: Pick<ReportFilters, "from" | "to">): Promise<ReportEvent[]> {
  const rows: ReportRow[] = [];
  for (let page = 0; page < REPORT_MAX_PAGES; page++) {
    const from = page * REPORT_PAGE_ROWS;
    const { data, error } = await client
      .rpc("venue_report_events", { p_venue_id: venueId, p_from: f.from ?? null, p_to: f.to ?? null })
      .range(from, from + REPORT_PAGE_ROWS - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as ReportRow[]));
    if ((data ?? []).length < REPORT_PAGE_ROWS) return rows.map(toReportEvent);
  }
  log("warn", "report_event_bound_reached", { venue_id: venueId, max: REPORT_MAX_PAGES * REPORT_PAGE_ROWS });
  return rows.map(toReportEvent);
}

export async function getReport(client: SupabaseClient, venueId: string, f: ReportFilters): Promise<ReportData> {
  const [events, rooms] = await Promise.all([listReportEvents(client, venueId, f), listRoomsWithSeatTotals(venueId, client)]);
  return buildReport(events, rooms.map((r) => ({ id: r.id, name: r.name, seatTotal: r.seatTotal })), f);
}
