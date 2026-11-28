// Floor-plan writes for DB tests (0190): halls and their plans are written
// by the manager routes only (service role, scoped to the venue). These call
// the same lib functions the routes do, finding the venue from the hall.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addRoomElementForVenue,
  updateRoomElementForVenue,
  type FixedElement,
  type FixedElementInput,
  type RoomLayoutElement,
  type RoomLayoutElementInput,
} from "@/lib/venue/floorplan";

async function venueOfRoom(db: SupabaseClient, roomId: string): Promise<string> {
  const { data, error } = await db.from("rooms").select("venue_id").eq("id", roomId).single();
  if (error) throw error;
  return data.venue_id;
}

export async function addRoomLayoutElementAs(db: SupabaseClient, input: RoomLayoutElementInput): Promise<RoomLayoutElement> {
  return (await addRoomElementForVenue(await venueOfRoom(db, input.room_id), "movable", input, db)) as RoomLayoutElement;
}

export async function addFixedElementAs(db: SupabaseClient, input: FixedElementInput): Promise<FixedElement> {
  return (await addRoomElementForVenue(await venueOfRoom(db, input.room_id), "fixed", input, db)) as FixedElement;
}

export async function moveRoomLayoutElementAs(db: SupabaseClient, id: string, x: number, y: number): Promise<RoomLayoutElement> {
  const { data, error } = await db.from("room_layout_elements").select("room_id").eq("id", id).single();
  if (error) throw error;
  const result = await updateRoomElementForVenue(await venueOfRoom(db, data.room_id), data.room_id, id, "movable", { x_cm: x, y_cm: y }, db);
  return result!.after as RoomLayoutElement;
}
