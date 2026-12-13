import type { SupabaseClient } from "@supabase/supabase-js";
import type { RoomSeating, Seat, SeatTable } from "./types";

// Reads shared by the couple (service role, server) and venue staff (RLS
// client, browser or server): numbering comes from event_room_tables*.

type TableRow = { element_id: string; label: string | null; ord: number; capacity: number };
type SeatListRow = { element_id: string; seat_number: number; guest_id: string | null; display_name: string };

function toTables(rows: TableRow[]): SeatTable[] {
  return rows
    .map((r) => ({ elementId: r.element_id, label: r.label, number: r.ord, capacity: r.capacity }))
    .sort((a, b) => a.number - b.number);
}

function toSeats(rows: SeatListRow[]): Seat[] {
  return rows.map((r) => ({
    elementId: r.element_id,
    seatNumber: r.seat_number,
    guestId: r.guest_id,
    guestName: r.guest_id ? null : r.display_name,
    displayName: r.display_name,
  }));
}

export async function readRoom(client: SupabaseClient, eventId: string, roomId: string, tablesFn: string) {
  const [tables, seats] = await Promise.all([
    client.rpc(tablesFn, { p_event_id: eventId, p_room_id: roomId }),
    client.rpc("event_seat_list", { p_event_id: eventId, p_room_id: roomId }),
  ]);
  if (tables.error) throw tables.error;
  if (seats.error) throw seats.error;
  return { tables: toTables(tables.data as TableRow[]), seats: toSeats(seats.data as SeatListRow[]) };
}

/** Only the tables (numbering and titles): for readers that must not touch the seat list at all (the kitchen sheet, print plans). */
export async function readRoomTables(client: SupabaseClient, eventId: string, roomId: string, tablesFn: string): Promise<SeatTable[]> {
  const { data, error } = await client.rpc(tablesFn, { p_event_id: eventId, p_room_id: roomId });
  if (error) throw error;
  return toTables(data as TableRow[]);
}

/** What venue staff see on an occupied seat: it is taken, by no one they may know. */
export const STAFF_OCCUPIED_LABEL = "Зафатено";

/**
 * Venue staff's read-only view (RLS client). The restaurant gets no guest
 * list by name (0210): the seat list already comes back without ids and with
 * "Зафатено" for taken seats, and the guest flags (which carried names) are
 * not read at all. Scrubbed again here so a stale database never leaks a
 * name into the staff screens.
 */
export async function getRoomSeatingForStaff(client: SupabaseClient, eventId: string, roomId: string): Promise<RoomSeating> {
  const { tables, seats } = await readRoom(client, eventId, roomId, "event_room_tables_for_staff");
  const scrubbed: Seat[] = seats.map((s) => ({
    elementId: s.elementId,
    seatNumber: s.seatNumber,
    guestId: null,
    guestName: null,
    displayName: s.displayName.trim() ? STAFF_OCCUPIED_LABEL : "",
  }));
  return { tables, seats: scrubbed, guests: [], flags: [] };
}
