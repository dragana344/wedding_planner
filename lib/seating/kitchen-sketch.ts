import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listEventLayoutElements, listFixedElements } from "@/lib/venue/floorplan";
import { listTableTypes } from "@/lib/venue/rooms";
import { buildPrintRoom, type PrintRoom } from "./print";
import { readRoomTables } from "./read";

// The hall sketch the restaurant finds "Маса 4" on. It is the printed plan's
// drawing (same items), with every table shown by its number, and it is built
// from the layout and the table numbering ONLY: the seat list is never read,
// so no guest name can reach it.

export type SketchRoom = { id: string; name: string; width_cm: number; height_cm: number };

/** `client` is the staff client of a venue that owns the event (checked by the caller). */
export async function kitchenSketchRooms(client: SupabaseClient, eventId: string, rooms: readonly SketchRoom[]): Promise<PrintRoom[]> {
  return Promise.all(
    rooms.map(async (room) => {
      const [layout, fixed, tableTypes, tables] = await Promise.all([
        listEventLayoutElements(eventId, room.id, client),
        listFixedElements(room.id, client),
        listTableTypes(room.id, client),
        readRoomTables(client, eventId, room.id, "event_room_tables_for_staff"),
      ]);
      return buildPrintRoom(room, layout, fixed, tables, tableTypes, new Map(), { numbersOnly: true });
    }),
  );
}
