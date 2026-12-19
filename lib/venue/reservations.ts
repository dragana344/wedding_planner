import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";
import type { EventType } from "./events";
import { MAX_LIST_ROWS } from "@/lib/list-bound";
import { checkSpace, spaceConflictError, tablesTakenMessage } from "./space";
import { listRoomLayoutElements, numberTables } from "./floorplan";
import { toMinutes } from "./time-of-day";

/**
 * Arrival-based lifecycle: reserved (booked, guests not here yet) -> seated
 * (guests physically at the table, set by staff when they arrive) ->
 * completed (guests left, set by staff) -> cancelled (never happened).
 */
export type ReservationStatus = "reserved" | "seated" | "completed" | "cancelled";

export interface Reservation {
  id: string;
  venue_id: string;
  room_id: string;
  guest_name: string;
  phone: string;
  email: string | null;
  date: string;
  start_time: string;
  end_time: string | null;
  party_size: number;
  status: ReservationStatus;
  event_type: EventType | null;
  note: string | null;
  /** Which staff member (waiter/barista) took the booking — "Келнер" on the form. */
  server_name: string | null;
  table_ids: string[];
  /** Project B §1: set only for the one reservation that is a mini-event's table claim. */
  event_id: string | null;
}

export interface ReservationInput {
  venue_id: string;
  room_id: string;
  guest_name: string;
  phone: string;
  email?: string | null;
  date: string;
  start_time: string;
  end_time?: string | null;
  party_size: number;
  status?: ReservationStatus;
  event_type?: EventType | null;
  note?: string | null;
  server_name?: string | null;
  table_ids: string[];
}

export const RESERVATION_STATUS_META: Record<
  ReservationStatus,
  { label: string; pill: "p-ok" | "p-warn" | "p-info" | "p-bad" }
> = {
  reserved: { label: "Резервирано", pill: "p-info" },
  // Deliberately distinct wording from the "Зафатена"/"Слободна" toggle
  // button text (which flips based on THIS status) — sharing exact words
  // caused duplicate-text collisions when both a pill and a button for a
  // different row render "Зафатена"/"Слободна" in the same list.
  seated: { label: "Присутни гости", pill: "p-warn" },
  completed: { label: "Завршена", pill: "p-ok" },
  cancelled: { label: "Откажана", pill: "p-bad" },
};

/** Reservations in these statuses no longer occupy a table. */
export const INACTIVE_STATUSES: ReservationStatus[] = ["cancelled", "completed"];

/** Still holding its tables: not cancelled, not finished. Cancelled and
 * completed rows are kept as the venue's history (0174), so lists and
 * counts filter with this instead of assuming every row is live. */
export function isActiveReservation(r: Pick<Reservation, "status">): boolean {
  return !INACTIVE_STATUSES.includes(r.status);
}

const RESERVATION_COLUMNS =
  "id, venue_id, room_id, guest_name, phone, email, date, start_time, end_time, party_size, status, event_type, note, server_name, event_id, reservation_tables(layout_element_id)";

interface ReservationRow {
  id: string;
  venue_id: string;
  room_id: string;
  guest_name: string;
  phone: string;
  email: string | null;
  date: string;
  start_time: string;
  end_time: string | null;
  party_size: number;
  status: ReservationStatus;
  event_type: EventType | null;
  note: string | null;
  server_name: string | null;
  event_id: string | null;
  reservation_tables: { layout_element_id: string }[] | null;
}

function mapRow(row: ReservationRow): Reservation {
  return {
    id: row.id,
    venue_id: row.venue_id,
    room_id: row.room_id,
    guest_name: row.guest_name,
    phone: row.phone,
    email: row.email,
    date: row.date,
    start_time: row.start_time,
    end_time: row.end_time,
    party_size: row.party_size,
    status: row.status,
    event_type: row.event_type,
    note: row.note,
    server_name: row.server_name,
    event_id: row.event_id,
    table_ids: (row.reservation_tables ?? []).map((t) => t.layout_element_id),
  };
}

/** The one reservation that is this mini-event's table claim, or null (a `full` event has none at all). */
export async function getReservationForEvent(
  eventId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<Reservation | null> {
  const { data, error } = await client.from("reservations").select(RESERVATION_COLUMNS).eq("event_id", eventId).maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

export interface ReservationCounts {
  /** Still holding tables (reserved or seated), any date. */
  total: number;
  reserved: number;
  seated: number;
}

/** Резервации's tiles, counted in the database (no row cap). */
export async function getReservationCounts(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<ReservationCounts> {
  const count = async (status: ReservationStatus) => {
    const { count: n, error } = await client
      .from("reservations")
      .select("id", { count: "exact", head: true })
      .eq("venue_id", venueId)
      .eq("status", status);
    if (error) throw error;
    return n ?? 0;
  };
  const [reserved, seated] = await Promise.all([count("reserved"), count("seated")]);
  return { total: reserved + seated, reserved, seated };
}

/** The tiles after one booking went from `from` to `to` (null: a new booking / a removed one). */
export function applyReservationCountChange(
  counts: ReservationCounts,
  from: ReservationStatus | null,
  to: ReservationStatus | null
): ReservationCounts {
  const next = { ...counts };
  for (const [status, delta] of [[from, -1], [to, 1]] as const) {
    if (status === "reserved" || status === "seated") {
      next[status] += delta;
      next.total += delta;
    }
  }
  return next;
}

export async function listReservationsForDate(
  venueId: string,
  date: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<Reservation[]> {
  const { data, error } = await client
    .from("reservations")
    .select(RESERVATION_COLUMNS)
    .eq("venue_id", venueId)
    .eq("date", date)
    .order("start_time", { ascending: true })
    .limit(MAX_LIST_ROWS);
  if (error) throw error;
  return (data ?? []).map(mapRow);
}

export async function listReservationsForRoom(
  roomId: string,
  date: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<Reservation[]> {
  const { data, error } = await client
    .from("reservations")
    .select(RESERVATION_COLUMNS)
    .eq("room_id", roomId)
    .eq("date", date)
    .not("status", "in", `(${INACTIVE_STATUSES.join(",")})`)
    .order("start_time", { ascending: true })
    .limit(MAX_LIST_ROWS);
  if (error) throw error;
  return (data ?? []).map(mapRow);
}

/** How long a table stays reserved when a booking has no explicit end time. */
const DEFAULT_RESERVATION_MINUTES = 180;

function expandRange(start: string, end: string | null): { s: number; e: number } {
  const s = toMinutes(start);
  let e = end ? toMinutes(end) : s + DEFAULT_RESERVATION_MINUTES;
  if (e <= s) e += 24 * 60;
  return { s, e };
}

/**
 * Whether two [start, end) windows on the same `date` overlap. A missing end
 * time is treated as a nominal 3-hour block. An end time at or before the
 * start time is treated as crossing midnight, adding 24h — the same
 * convention migration 0015 established for events.
 *
 * Two DIFFERENT reservations, not just one record's own start/end, can be
 * adjacent across a midnight boundary (e.g. a 22:00-02:00 booking and a
 * separate 01:00-03:00 booking recorded under the same `date` really do
 * overlap). Checking b against a at three offsets (-24h, 0, +24h) correctly
 * catches this without needing to guess which record "really" spans the
 * boundary.
 */
export function rangesOverlap(aStart: string, aEnd: string | null, bStart: string, bEnd: string | null): boolean {
  const a = expandRange(aStart, aEnd);
  const b = expandRange(bStart, bEnd);
  for (const shiftMinutes of [-24 * 60, 0, 24 * 60]) {
    const bs = b.s + shiftMinutes;
    const be = b.e + shiftMinutes;
    if (a.s < be && a.e > bs) return true;
  }
  return false;
}

/** Whole-day index for a "YYYY-MM-DD" date string, for unambiguous date arithmetic. */
function toDayIndex(date: string): number {
  return Math.round(new Date(`${date}T00:00:00Z`).getTime() / 86400000);
}

/** "YYYY-MM-DD" date shifted by deltaDays (may be negative). */
function shiftDate(date: string, deltaDays: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * A reservation's true, unambiguous absolute span in minutes, anchored to
 * its own date. Used only for cross-date comparisons, where there's no
 * "which night does this early time belong to" ambiguity to resolve (that
 * ambiguity only exists when comparing two records sharing the SAME date
 * value — see rangesOverlap for that case).
 */
function absoluteSpan(date: string, start: string, end: string | null): { s: number; e: number } {
  const day = toDayIndex(date);
  const s = day * 1440 + toMinutes(start);
  let e = end ? day * 1440 + toMinutes(end) : s + DEFAULT_RESERVATION_MINUTES;
  if (e <= s) e += 24 * 60;
  return { s, e };
}

/**
 * Whether two reservations (each identified by its own date + time window)
 * overlap in real-world time. Same-date comparisons defer to rangesOverlap
 * (which resolves the early-time ambiguity per Task 2's established
 * convention); different-date comparisons use an unambiguous absolute-time
 * check instead, since dates more than 1 day apart can never overlap given
 * the ~28h maximum span a single reservation can have, and adjacent dates
 * need the true anchored comparison, not the same-date heuristic (which
 * would produce false positives across genuinely different days).
 */
function reservationsOverlap(
  aDate: string,
  aStart: string,
  aEnd: string | null,
  bDate: string,
  bStart: string,
  bEnd: string | null
): boolean {
  if (aDate === bDate) {
    return rangesOverlap(aStart, aEnd, bStart, bEnd);
  }
  if (Math.abs(toDayIndex(aDate) - toDayIndex(bDate)) > 1) {
    return false;
  }
  const a = absoluteSpan(aDate, aStart, aEnd);
  const b = absoluteSpan(bDate, bStart, bEnd);
  return a.s < b.e && a.e > b.s;
}

export async function findConflictingTables(
  roomId: string,
  date: string,
  startTime: string,
  endTime: string | null,
  tableIds: string[],
  excludeReservationId: string | null,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<string[]> {
  const candidateDates = [shiftDate(date, -1), date, shiftDate(date, 1)];
  const candidateLists = await Promise.all(
    candidateDates.map((d) => listReservationsForRoom(roomId, d, client))
  );
  const existing = candidateLists.flat();
  const conflicting = new Set<string>();
  for (const r of existing) {
    if (excludeReservationId && r.id === excludeReservationId) continue;
    // A seated party is physically at the table, regardless of what the
    // assumed time window says — but only on its own day. A reservation
    // nobody marked as left must not keep its tables blocked on the days
    // after; from then on only its real time window counts.
    const blocks =
      (r.status === "seated" && r.date === date) ||
      reservationsOverlap(date, startTime, endTime, r.date, r.start_time, r.end_time);
    if (!blocks) continue;
    for (const tableId of r.table_ids) {
      if (tableIds.includes(tableId)) conflicting.add(tableId);
    }
  }
  return Array.from(conflicting);
}

export interface TableAvailability {
  /** Genuinely occupied at the candidate instant — shown red on the floor plan. */
  reserved: string[];
}

/**
 * Purely advisory, floor-plan-facing table status for a candidate (date,
 * startTime) — NOT used to gate submission (createReservation always runs
 * its own accurate findConflictingTables check regardless of this). Flags
 * only tables genuinely occupied right at that instant — no advance-warning
 * lead time: "when a table is reserved we reserve it and don't add hours in
 * which it cannot be used" (explicitly rejected for the whole seating
 * system, not just one project — spec §9 of the 2026-11-02 seating-remodel
 * design). A table a party is due at in ten minutes is shown free until
 * that minute actually arrives; the venue decides how it wants to work.
 *
 * With `endTime` (T1.3: the new-reservation window, which is about to save
 * exactly that interval) the whole [startTime, endTime] counts, the same
 * span the save checks, null being the usual 3 hours: a table shown free
 * there must not be refused one step later.
 */
export async function getTableAvailability(
  roomId: string,
  date: string,
  startTime: string,
  tableIds: string[],
  excludeReservationId: string | null,
  client: SupabaseClient = resolveSupabaseClient(),
  endTime?: string | null
): Promise<TableAvailability> {
  const candidateDates = [shiftDate(date, -1), date, shiftDate(date, 1)];
  const candidateLists = await Promise.all(
    candidateDates.map((d) => listReservationsForRoom(roomId, d, client))
  );
  const existing = candidateLists.flat();
  const candidateStart = absoluteSpan(date, startTime, null).s;

  const reserved = new Set<string>();
  for (const r of existing) {
    if (excludeReservationId && r.id === excludeReservationId) continue;
    const rSpan = absoluteSpan(r.date, r.start_time, r.end_time);
    const occupiedNow =
      endTime === undefined
        ? candidateStart >= rSpan.s && candidateStart < rSpan.e
        : reservationsOverlap(date, startTime, endTime, r.date, r.start_time, r.end_time);
    for (const tableId of r.table_ids) {
      if (!tableIds.includes(tableId)) continue;
      // A seated party occupies the table on its own day regardless of the
      // assumed window; otherwise only the real, current overlap counts.
      if ((r.status === "seated" && r.date === date) || occupiedNow) reserved.add(tableId);
    }
  }
  return { reserved: Array.from(reserved) };
}

/** "Масите 3, 4 се зафатени во тоа време.", numbered as the hall's floor plan shows them. */
export async function tablesTakenMessageFor(
  roomId: string,
  tableIds: string[],
  client: SupabaseClient = resolveSupabaseClient()
): Promise<string> {
  const numbers = numberTables(await listRoomLayoutElements(roomId, client));
  return tablesTakenMessage(tableIds.map((id) => numbers.get(id) ?? null));
}

/** When the database caught a race the checks above missed (0035): 23P01, or 40P01 when both waited on each other. */
const TABLE_CONFLICT_MESSAGE = "Една или повеќе од избраните маси се веќе резервирани за тоа време.";

function tableWriteError(err: { code?: string }): Error | { code?: string } {
  const space = spaceConflictError(err);
  if (space) return space;
  if (err.code === "23P01" || err.code === "40P01") return new Error(TABLE_CONFLICT_MESSAGE);
  return err;
}

export async function createReservation(
  input: ReservationInput,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<Reservation> {
  // 0186: a full event in the hall, or the tables taken — the same message
  // the database would give, before anything is written.
  const blocked = await checkSpace(
    input.venue_id,
    {
      kind: "reservation",
      room_ids: [input.room_id],
      date: input.date,
      start_time: input.start_time,
      end_time: input.end_time ?? null,
      table_ids: input.table_ids,
    },
    client
  );
  if (blocked) throw new Error(blocked);
  const conflicts = await findConflictingTables(
    input.room_id,
    input.date,
    input.start_time,
    input.end_time ?? null,
    input.table_ids,
    null,
    client
  );
  if (conflicts.length > 0) {
    throw new Error(await tablesTakenMessageFor(input.room_id, conflicts, client));
  }

  const { data: reservation, error } = await client
    .from("reservations")
    .insert({
      venue_id: input.venue_id,
      room_id: input.room_id,
      guest_name: input.guest_name,
      phone: input.phone,
      email: input.email ?? null,
      date: input.date,
      start_time: input.start_time,
      end_time: input.end_time ?? null,
      party_size: input.party_size,
      status: input.status ?? "reserved",
      event_type: input.event_type ?? null,
      note: input.note ?? null,
      server_name: input.server_name ?? null,
    })
    .select("id")
    .single();
  if (error) throw tableWriteError(error);

  if (input.table_ids.length > 0) {
    const { error: tablesError } = await client
      .from("reservation_tables")
      .insert(input.table_ids.map((layout_element_id) => ({ reservation_id: reservation.id, layout_element_id })));
    if (tablesError) {
      // The reservations row already committed but has no tables attached —
      // remove it so a failed createReservation call never leaves an
      // orphaned row behind. Staff have no DELETE on reservations (0178);
      // this function removes only a just-made booking with no tables.
      await client.rpc("discard_unbooked_reservation", { p_reservation_id: reservation.id });
      // The database's no-overlap constraint (migration 0035) caught a
      // booking that raced ours past the check above.
      throw tableWriteError(tablesError);
    }
  }

  const { data, error: fetchError } = await client
    .from("reservations")
    .select(RESERVATION_COLUMNS)
    .eq("id", reservation.id)
    .single();
  if (fetchError) throw fetchError;
  return mapRow(data);
}

/**
 * Replaces a reservation's table assignment outright — the Маси tab (Project
 * B §3), where staff add or remove tables as a mini-event's guest count
 * changes. Re-checks conflicts excluding the reservation's own current
 * tables, so a table it already holds is never reported as conflicting with
 * itself; then replace_reservation_tables (0189) swaps them in one
 * transaction under the hall's lock, so a refusal leaves the old tables.
 * Service role (PUT /api/venue/reservations/[id]/tables): staff have no
 * update or delete on reservation_tables.
 */
export async function updateReservationTables(
  reservationId: string,
  venueId: string,
  roomId: string,
  date: string,
  startTime: string,
  endTime: string | null,
  tableIds: string[],
  client: SupabaseClient
): Promise<Reservation> {
  const conflicts = await findConflictingTables(roomId, date, startTime, endTime, tableIds, reservationId, client);
  if (conflicts.length > 0) throw new Error(await tablesTakenMessageFor(roomId, conflicts, client));

  const { data: replaced, error } = await client.rpc("replace_reservation_tables", {
    p_venue_id: venueId,
    p_reservation_id: reservationId,
    p_table_ids: tableIds,
  });
  if (error) throw plainRefusal(error) ?? tableWriteError(error);
  if (!replaced) throw new ReservationNotFoundError();

  const { data, error: fetchError } = await client.from("reservations").select(RESERVATION_COLUMNS).eq("id", reservationId).single();
  if (fetchError) throw fetchError;
  return mapRow(data);
}

/** A Macedonian refusal raised by a 0189 function (P0001), as a plain Error. */
function plainRefusal(err: { code?: string; message?: string }): Error | null {
  return err.code === "P0001" && typeof err.message === "string" && /[А-Яа-я]/.test(err.message) ? new Error(err.message) : null;
}

/**
 * Permanently removes a reservation (and its table assignments, via
 * cascade). Low-level and unaudited, service role only (staff have no
 * DELETE on reservations since 0178): the venue UI never calls it — staff
 * cancel (status 'cancelled', the row stays) and only hard-delete an
 * already cancelled/completed booking through deleteInactiveReservation.
 */
export async function deleteReservation(
  reservationId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const { error } = await client.from("reservations").delete().eq("id", reservationId);
  if (error) throw error;
}

export class ReservationNotFoundError extends Error {
  constructor() {
    super("Резервацијата не е пронајдена.");
  }
}

/** Who did it, for the audit row (0174): the staff user and, when elevated, the manager; else the staff member's typed name (0188). */
export type ReservationActor = { actorId: string | null; managerName: string | null; staffName?: string | null };

/**
 * Sets a reservation's status through set_reservation_status (0174), which
 * audits cancel/complete/restore. For a mini event's reservation,
 * 'cancelled' cancels the event itself (its reservation follows). The venue
 * route calls this with the service-role client, so venueId scopes it.
 */
export async function setReservationStatus(
  reservationId: string,
  venueId: string,
  status: ReservationStatus,
  actor: ReservationActor,
  client: SupabaseClient
): Promise<void> {
  const { data, error } = await client.rpc("set_reservation_status", {
    p_reservation_id: reservationId,
    p_venue_id: venueId,
    p_status: status,
    p_actor_id: actor.actorId,
    p_manager_name: actor.managerName,
    p_staff_name: actor.managerName ? null : (actor.staffName ?? null),
  });
  // Restoring a booking whose tables (0035) or hall (0186) were taken since.
  if (error) throw tableWriteError(error);
  if (!data) throw new ReservationNotFoundError();
}

/**
 * "Избриши засекогаш": removes an ordinary reservation that is already
 * cancelled or completed, with an audit row naming it (0174). A mini
 * event's reservation is removed only with its event.
 */
export async function deleteInactiveReservation(
  reservationId: string,
  venueId: string,
  actor: ReservationActor,
  client: SupabaseClient
): Promise<void> {
  const { data, error } = await client.rpc("delete_reservation_as_staff", {
    p_reservation_id: reservationId,
    p_venue_id: venueId,
    p_actor_id: actor.actorId,
    p_manager_name: actor.managerName,
    p_staff_name: actor.managerName ? null : (actor.staffName ?? null),
  });
  if (error) throw error;
  if (!data) throw new ReservationNotFoundError();
}

/** One reservation of this venue (the route reads it with the service-role client), or null. */
export async function getVenueReservation(
  reservationId: string,
  venueId: string,
  client: SupabaseClient
): Promise<Reservation | null> {
  const { data, error } = await client
    .from("reservations")
    .select(RESERVATION_COLUMNS)
    .eq("id", reservationId)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}
