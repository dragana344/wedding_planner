import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

// Seat lists per table (event_seat_assignments, 0070/0071). Table numbers and
// capacities always come from the database (event_room_tables), so the
// couple, the venue and the guests see the same "Маса N".

import type { RoomSeating, SeatGuest, SeatInput } from "./types";

export type { RoomSeating, Seat, SeatGuest, SeatInput, SeatTable } from "./types";
export { tableTitle } from "./types";
export { getRoomSeatingForStaff } from "./read";
import { readRoom } from "./read";
import { seatFlags } from "./flags";
import { captureCoupleSnapshot, pushCoupleHistory } from "@/lib/couple/seating";
import { selectAllPages } from "@/lib/list-bound";

async function assertRoomBelongsToEvent(client: SupabaseClient, eventId: string, roomId: string): Promise<void> {
  const { data, error } = await client
    .from("event_rooms")
    .select("room_id")
    .eq("event_id", eventId)
    .eq("room_id", roomId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Салата не е доделена на овој настан.");
}

/** The couple's view of one room: tables, seats and every guest with how many seats they hold (event-wide). */
export async function getRoomSeating(eventId: string, roomId: string): Promise<RoomSeating> {
  const client = createServiceRoleClient();
  await assertRoomBelongsToEvent(client, eventId, roomId);
  const [{ tables, seats }, guests, taken] = await Promise.all([
    readRoom(client, eventId, roomId, "event_room_tables"),
    // Same order the organizer's own Guests page uses (lib/couple/guests.ts)
    // — they enter guests group by group (one family, then the next), and
    // the seating rail should read the same way, not alphabetically.
    // Every guest and every taken seat, page by page (at most 1000 rows per request).
    selectAllPages(
      (from, to) =>
        client.from("event_guests").select("id, full_name, party_size, side, rsvp_status").eq("event_id", eventId).order("created_at").order("id").range(from, to),
      "event_guests (seating)",
    ),
    selectAllPages(
      (from, to) => client.from("event_seat_assignments").select("guest_id").eq("event_id", eventId).not("guest_id", "is", null).order("id").range(from, to),
      "event_seat_assignments (seating)",
    ),
  ]);
  const counts = new Map<string, number>();
  for (const row of taken) counts.set(row.guest_id as string, (counts.get(row.guest_id as string) ?? 0) + 1);
  const seatGuests: SeatGuest[] = guests.map((g) => ({
    id: g.id,
    fullName: g.full_name,
    partySize: g.party_size,
    seatsTaken: counts.get(g.id) ?? 0,
    side: (g.side as SeatGuest["side"]) ?? null,
    rsvpStatus: g.rsvp_status,
  }));
  return {
    tables,
    seats,
    guests: seatGuests,
    flags: seatFlags(
      seatGuests.map((g) => ({ ...g, rsvpStatus: g.rsvpStatus ?? "" })),
      seats,
      tables,
    ),
  };
}

/** Replaces one table's seat list in one transaction. Blank seats are simply left out. */
export async function replaceTableSeats(
  eventId: string,
  roomId: string,
  elementId: string,
  seats: SeatInput[],
  { recordHistory = false, expected }: { recordHistory?: boolean; expected?: SeatInput[] } = {},
): Promise<void> {
  const client = createServiceRoleClient();
  await assertRoomBelongsToEvent(client, eventId, roomId);
  // The couple's saves are undo steps too, so undoing a later layout edit
  // does not silently drop them — recorded only once the save went through.
  const before = recordHistory ? await captureCoupleSnapshot(eventId, roomId, client) : null;
  const toRows = (list: SeatInput[]) =>
    list
      .map((s) => ({ seat_number: s.seatNumber, guest_id: s.guestId ?? null, guest_name: s.guestId ? null : s.guestName?.trim() || null }))
      .filter((s) => s.guest_id || s.guest_name);
  const rows = toRows(seats);
  const { error } = await client.rpc("replace_table_seats", {
    p_event_id: eventId,
    p_room_id: roomId,
    p_element_id: elementId,
    p_seats: rows,
    p_expected: expected ? toRows(expected) : null,
  });
  if (error) throw error;
  if (before) await pushCoupleHistory(eventId, roomId, before, client);
}

/**
 * The seating rail's drag-and-drop: seats `guestId` at `to`, atomically
 * vacating `from` first when given (an already-seated guest dragged to a
 * different table). One undo step per drop, same convention as
 * replaceTableSeats.
 */
export async function moveEventSeat(
  eventId: string,
  roomId: string,
  guestId: string,
  to: { elementId: string; seatNumber: number },
  from?: { elementId: string; seatNumber: number },
): Promise<void> {
  const client = createServiceRoleClient();
  await assertRoomBelongsToEvent(client, eventId, roomId);
  const before = await captureCoupleSnapshot(eventId, roomId, client);
  const { error } = await client.rpc("move_event_seat", {
    p_event_id: eventId,
    p_room_id: roomId,
    p_guest_id: guestId,
    p_to_element_id: to.elementId,
    p_to_seat_number: to.seatNumber,
    p_from_element_id: from?.elementId ?? null,
    p_from_seat_number: from?.seatNumber ?? null,
  });
  if (error) throw error;
  await pushCoupleHistory(eventId, roomId, before, client);
}

export const SEAT_LIST_CHANGED_ERROR = "Листата е сменета на друг уред. Освежете ја и обидете се повторно.";

const SEAT_HINT_MESSAGES: Record<string, string> = {
  over_capacity: "Столчето е надвор од масата.",
  party_full: "Гостинот веќе ги има сите свои места.",
  other_event: "Гостинот не е од овој настан.",
  no_table: "Масата повеќе ја нема во распоредот. Освежете.",
};

/**
 * The user-facing reason a seat write was refused (a 409), or null when the
 * error is not one the user caused: another device saved first (S3001), a
 * seat taken twice (23505), a guest gone (23503), or a seat trigger refusal
 * whose hint (0076) names the cause.
 */
export function seatConflictMessage(err: unknown): string | null {
  const { code, hint } = (err ?? {}) as { code?: string; hint?: string | null };
  if (code === "S3001") return SEAT_LIST_CHANGED_ERROR;
  if (code === "23505") return "Столчето е зафатено. Освежете.";
  if (code === "23503") return "Гостинот повеќе не е на листата. Освежете.";
  if (code === "23514") return (hint && SEAT_HINT_MESSAGES[hint]) || "Столчето не може да се зачува.";
  return null;
}
