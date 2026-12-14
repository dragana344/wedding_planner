import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildKitchenTables,
  type KitchenAllergyRow,
  type KitchenPartyMenu,
  type KitchenRoomInput,
  type KitchenSeatRow,
  type KitchenSeatStatus,
  type KitchenSent,
  type KitchenTablesView,
} from "@/lib/kitchen-tables";
import { sentHeadcount, toMenuSubmission, type MenuSubmission, type MenuSubmissionRow } from "@/lib/menu-numbers";
import { readRoomTables } from "@/lib/seating/read";
import { selectAllPages } from "@/lib/list-bound";

// The restaurant's table-by-table view. It reads with the signed-in staff
// client only: `event_kitchen_seats` (0210/0212) returns seats and menus and
// `event_kitchen_allergies` (0212) the nameless allergy texts — never a guest
// name or id — and the tables' own numbering
// comes from `event_room_tables_for_staff`, as on the plan.

type SeatRpcRow = {
  room_id: string;
  element_id: string;
  seat_number: number;
  status: string;
  menu_template_id: string | null;
  menu_name: string | null;
  party_group: number | null;
  party_menus: { menu_template_id?: string | null; menu_name: string | null; count: number; no_meal: boolean }[] | null;
  allergy_note: string | null;
};

type AllergyRpcRow = { allergy_text: string; total_count: number; unseated_count: number };

const STATUSES = new Set<KitchenSeatStatus>(["menu", "no_meal", "mixed", "no_choice", "manual"]);

/** Rebuilds the rows from the function's output; an unknown status (even a stray "declined") is read as "no choice" rather than guessed at. */
export function toKitchenSeats(rows: readonly SeatRpcRow[] | null): KitchenSeatRow[] {
  return (rows ?? []).map((r) => ({
    roomId: r.room_id,
    elementId: r.element_id,
    seatNumber: r.seat_number,
    status: STATUSES.has(r.status as KitchenSeatStatus) ? (r.status as KitchenSeatStatus) : "no_choice",
    menuTemplateId: r.menu_template_id,
    menuName: r.menu_name,
    partyGroup: r.party_group,
    partyMenus: r.party_menus ? r.party_menus.map((m): KitchenPartyMenu => ({ menuTemplateId: m.menu_template_id ?? null, menuName: m.menu_name, count: m.count, noMeal: Boolean(m.no_meal) })) : null,
    allergyNote: r.allergy_note,
  }));
}

export function toKitchenAllergies(rows: readonly AllergyRpcRow[] | null): KitchenAllergyRow[] {
  return (rows ?? []).map((r) => ({ text: r.allergy_text, total: r.total_count, unseated: r.unseated_count }));
}

/** What the latest sending told the venue, for the cross-check: real counts by menu id, the estimate stated apart. */
export function kitchenSentFrom(latest: MenuSubmission | null): KitchenSent | null {
  if (!latest) return null;
  return {
    menus: latest.numbers.menus.map((m) => ({ id: m.id, name: m.name, count: m.count })),
    noMeal: latest.numbers.noMeal ?? 0,
    estimated: latest.estimate?.total ?? 0,
    headcount: sentHeadcount(latest),
  };
}

/**
 * The nameless table data of one event. `client` is the staff client of a
 * venue that owns the event (checked by the caller); `sent` is the latest
 * sending's counts for the cross-check.
 */
export async function kitchenTablesView(client: SupabaseClient, eventId: string, sent: KitchenSent | null): Promise<KitchenTablesView> {
  const { data: event, error } = await client
    .from("events")
    .select("event_rooms(room_id, rooms(id, name))")
    .eq("id", eventId)
    .single();
  if (error) throw error;
  type RoomRow = { id: string; name: string };
  const rooms = (event.event_rooms as unknown as { rooms: RoomRow | RoomRow[] | null }[])
    .map((er) => (Array.isArray(er.rooms) ? er.rooms[0] : er.rooms))
    .filter((r): r is RoomRow => Boolean(r))
    .sort((a, b) => a.name.localeCompare(b.name, "mk"));

  const [seatRows, allergyRows, inputs] = await Promise.all([
    selectAllPages<SeatRpcRow>(
      (from, to) => client.rpc("event_kitchen_seats", { p_event_id: eventId }).order("room_id").order("element_id").order("seat_number").range(from, to),
      "event_kitchen_seats",
    ),
    client.rpc("event_kitchen_allergies", { p_event_id: eventId }),
    Promise.all(
      rooms.map(async (room): Promise<KitchenRoomInput> => {
        const tables = await readRoomTables(client, eventId, room.id, "event_room_tables_for_staff");
        return {
          roomId: room.id,
          roomName: room.name,
          // Number only: the couple's own name for a table means nothing to the restaurant.
          // Just a head table (number 0, no number to be found by) passes its name.
          tables: tables.map((t) => ({ elementId: t.elementId, number: t.number, name: t.number > 0 ? null : t.label })),
        };
      }),
    ),
  ]);
  if (allergyRows.error) throw allergyRows.error;
  return buildKitchenTables(inputs, toKitchenSeats(seatRows), sent, toKitchenAllergies(allergyRows.data as AllergyRpcRow[] | null));
}

// Never the per-guest allergy column: the venue cannot read it any more (0210).
const SENT_COLUMNS = "id, sent_at, sent_by, counts, menu_titles, total, seen_at, seen_by, source, unanswered, allergy_summary, no_meal_count, estimated_counts, estimated_total";

/** The tables with the latest sending's counts read alongside, for the cross-check. */
export async function kitchenTablesForEvent(client: SupabaseClient, eventId: string): Promise<KitchenTablesView> {
  const { data, error } = await client
    .from("event_menu_submissions")
    .select(SENT_COLUMNS)
    .eq("event_id", eventId)
    .order("sent_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  if (error) throw error;
  const latest = (data ?? []).length > 0 ? toMenuSubmission((data as unknown as MenuSubmissionRow[])[0]) : null;
  return kitchenTablesView(client, eventId, kitchenSentFrom(latest));
}
