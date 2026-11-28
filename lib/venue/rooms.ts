import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";

export interface Room {
  id: string;
  venue_id: string;
  name: string;
  width_cm: number;
  height_cm: number;
  /** 0157: where the room is, when it differs from (or adds to) the venue's own address. */
  address?: string | null;
  map_url?: string | null;
  /** 0190: a "deleted" hall with history — kept for past events, offered nowhere new. */
  archived_at?: string | null;
}

const ROOM_COLUMNS = "id, venue_id, name, width_cm, height_cm, address, map_url, archived_at";

export interface RoomPlaceInput {
  address?: string | null;
  map_url?: string | null;
}

export interface TableType {
  id: string;
  room_id: string;
  name: string;
  shape: "round" | "rectangular";
  seats: number;
  width_cm: number;
  length_cm: number;
  quantity: number;
}

export interface TableTypeInput {
  room_id: string;
  name: string;
  shape: "round" | "rectangular";
  seats: number;
  width_cm: number;
  length_cm: number;
  quantity: number;
}

/** Every hall, archived ones too (0190): past events, reports and search still name them. Pickers drop `archived_at` ones. */
export async function listRooms(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<Room[]> {
  const { data, error } = await client
    .from("rooms")
    .select(ROOM_COLUMNS)
    .eq("venue_id", venueId)
    .order("name");
  if (error) throw error;
  return data;
}

export const ROOM_NAME_REQUIRED_ERROR = "Внесете име на просторијата.";

/** A name of only spaces passes the form's `required`, so it is checked here. */
function cleanRoomName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error(ROOM_NAME_REQUIRED_ERROR);
  return trimmed;
}

export const ROOM_MAP_URL_ERROR = "Линкот до мапата мора да почнува со http:// или https://.";

/** Empty address/link become null; a link must be a web link. */
function cleanRoomPlace(place: RoomPlaceInput): { address: string | null; map_url: string | null } {
  const address = place.address?.trim() || null;
  const mapUrl = place.map_url?.trim() || null;
  if (mapUrl && !/^https?:\/\//i.test(mapUrl)) throw new Error(ROOM_MAP_URL_ERROR);
  return { address, map_url: mapUrl };
}

/** POST /api/venue/rooms (manager, service role since 0190). */
export async function createRoom(venueId: string, name: string, place: RoomPlaceInput, client: SupabaseClient): Promise<Room> {
  const { data, error } = await client
    .from("rooms")
    .insert({ venue_id: venueId, name: cleanRoomName(name), ...cleanRoomPlace(place) })
    .select(ROOM_COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export interface RoomPatch extends RoomPlaceInput {
  name?: string;
  width_cm?: number;
  height_cm?: number;
}

/**
 * PATCH /api/venue/rooms/[id] (manager, service role since 0190): name,
 * address and map link from the room's edit form, or its size. Returns the
 * room before and after (for the audit row); null when it isn't this venue's.
 */
export async function updateRoomForVenue(
  venueId: string,
  roomId: string,
  patch: RoomPatch,
  client: SupabaseClient,
): Promise<{ before: Room; after: Room } | null> {
  const { data: before, error: findError } = await client
    .from("rooms")
    .select(ROOM_COLUMNS)
    .eq("id", roomId)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (findError) throw findError;
  if (!before) return null;
  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) update.name = cleanRoomName(patch.name);
  if (patch.address !== undefined || patch.map_url !== undefined) {
    Object.assign(update, cleanRoomPlace({ address: patch.address ?? before.address, map_url: patch.map_url ?? before.map_url }));
  }
  if (patch.width_cm !== undefined) update.width_cm = patch.width_cm;
  if (patch.height_cm !== undefined) update.height_cm = patch.height_cm;
  const { data: after, error } = await client.from("rooms").update(update).eq("id", roomId).select(ROOM_COLUMNS).single();
  if (error) throw error;
  return { before, after };
}

/** "Врати" (0190): an archived hall is offered for new events and bookings again. Null when it isn't this venue's archived hall. */
export async function restoreRoomForVenue(venueId: string, roomId: string, client: SupabaseClient): Promise<Room | null> {
  const { data, error } = await client
    .from("rooms")
    .update({ archived_at: null })
    .eq("id", roomId)
    .eq("venue_id", venueId)
    .not("archived_at", "is", null)
    .select(ROOM_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** The venue's archived halls, newest archived first — listed so a hall can be restored. */
export async function listArchivedRooms(venueId: string, client: SupabaseClient = resolveSupabaseClient()): Promise<Room[]> {
  const { data, error } = await client
    .from("rooms")
    .select(ROOM_COLUMNS)
    .eq("venue_id", venueId)
    .not("archived_at", "is", null)
    .order("archived_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function listTableTypes(
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<TableType[]> {
  const { data, error } = await client
    .from("table_types")
    .select("id, room_id, name, shape, seats, width_cm, length_cm, quantity")
    .eq("room_id", roomId)
    .order("name");
  if (error) throw error;
  return data;
}

export interface RoomWithSeatTotal extends Room {
  tableTypeCount: number;
  seatTotal: number;
}

/** The venue's halls in use, with their seats; archived halls (0190) only with `includeArchived`. */
export async function listRoomsWithSeatTotals(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
  { includeArchived = false }: { includeArchived?: boolean } = {},
): Promise<RoomWithSeatTotal[]> {
  let query = client
    .from("rooms")
    .select(`${ROOM_COLUMNS}, table_types(seats, quantity)`)
    .eq("venue_id", venueId);
  if (!includeArchived) query = query.is("archived_at", null);
  const { data, error } = await query.order("name");
  if (error) throw error;

  return (data ?? []).map((room) => {
    const tableTypes = (room.table_types ?? []) as { seats: number; quantity: number }[];
    return {
      id: room.id,
      venue_id: room.venue_id,
      name: room.name,
      width_cm: room.width_cm,
      height_cm: room.height_cm,
      address: room.address,
      map_url: room.map_url,
      archived_at: room.archived_at,
      tableTypeCount: tableTypes.length,
      seatTotal: tableTypes.reduce((sum, t) => sum + t.seats * t.quantity, 0),
    };
  });
}

export async function getRoomById(
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<Room | null> {
  const { data, error } = await client
    .from("rooms")
    .select(ROOM_COLUMNS)
    .eq("id", roomId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

const TABLE_TYPE_COLUMNS = "id, room_id, name, shape, seats, width_cm, length_cm, quantity";

/** Whether a hall is this venue's (the manager routes' scope check). */
export async function isVenueRoom(venueId: string, roomId: string, client: SupabaseClient): Promise<boolean> {
  const { data, error } = await client.from("rooms").select("id").eq("id", roomId).eq("venue_id", venueId).maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** POST /api/venue/rooms/[id]/table-types (manager, service role since 0190). Null when the hall isn't this venue's. */
export async function createTableType(venueId: string, input: TableTypeInput, client: SupabaseClient): Promise<TableType | null> {
  if (!(await isVenueRoom(venueId, input.room_id, client))) return null;
  const { data, error } = await client.from("table_types").insert(input).select(TABLE_TYPE_COLUMNS).single();
  if (error) throw error;
  return data;
}

/** PATCH /api/venue/rooms/[id]/table-types/[typeId] (manager, service role since 0190): the type before and after; null when it isn't in this venue's hall. */
export async function updateTableTypeForVenue(
  venueId: string,
  tableTypeId: string,
  input: Omit<TableTypeInput, "room_id">,
  client: SupabaseClient,
): Promise<{ before: TableType; after: TableType } | null> {
  const { data: before, error: findError } = await client.from("table_types").select(TABLE_TYPE_COLUMNS).eq("id", tableTypeId).maybeSingle();
  if (findError) throw findError;
  if (!before || !(await isVenueRoom(venueId, before.room_id, client))) return null;
  const { data: after, error } = await client.from("table_types").update(input).eq("id", tableTypeId).select(TABLE_TYPE_COLUMNS).single();
  if (error) throw error;
  return { before, after };
}

/**
 * Removes a table type of this venue's hall (0189: manager route, service
 * role — staff can't delete from the browser). Its placed tables stay,
 * without a type (0076 unseats guests above the gone seats). Null when it
 * isn't this venue's.
 */
export async function deleteTableTypeForVenue(
  venueId: string,
  tableTypeId: string,
  client: SupabaseClient
): Promise<{ room_id: string; name: string; seats: number; quantity: number } | null> {
  const { data, error } = await client
    .from("table_types")
    .select("id, room_id, name, seats, quantity, rooms!inner(venue_id)")
    .eq("id", tableTypeId)
    .eq("rooms.venue_id", venueId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { error: deleteError } = await client.from("table_types").delete().eq("id", tableTypeId);
  if (deleteError) throw deleteError;
  return { room_id: data.room_id, name: data.name, seats: data.seats, quantity: data.quantity };
}

/**
 * What keeps a room from being deleted (0189): its events from today on that
 * aren't cancelled or finished, and its live reservations from today on.
 * `history` (0190): any event or reservation at all — such a hall is
 * archived instead. Only a hint for the confirm — the delete route decides.
 */
export async function roomUsage(roomId: string, today: string): Promise<{ events: number; reservations: number; history: boolean }> {
  const client = resolveSupabaseClient();
  const [events, reservations, pastEvents, pastReservations] = await Promise.all([
    client
      .from("event_rooms")
      .select("event_id, events!inner(event_date, status)", { count: "exact", head: true })
      .eq("room_id", roomId)
      .gte("events.event_date", today)
      .not("events.status", "in", "(cancelled,completed)"),
    // Only live bookings: cancelled/completed ones are kept as history (0174).
    client
      .from("reservations")
      .select("id", { count: "exact", head: true })
      .eq("room_id", roomId)
      .gte("date", today)
      .not("status", "in", "(cancelled,completed)"),
    client.from("event_rooms").select("event_id", { count: "exact", head: true }).eq("room_id", roomId),
    client.from("reservations").select("id", { count: "exact", head: true }).eq("room_id", roomId),
  ]);
  for (const r of [events, reservations, pastEvents, pastReservations]) if (r.error) throw r.error;
  return {
    events: events.count ?? 0,
    reservations: reservations.count ?? 0,
    history: (pastEvents.count ?? 0) + (pastReservations.count ?? 0) > 0,
  };
}

export type DeleteRoomResult =
  | { refused: string }
  | { result: "archived" | "deleted"; name: string; past_events: number; past_reservations: number };

/**
 * DELETE /api/venue/rooms/[id] (manager, service role): refused while the
 * hall has an event or reservation that hasn't ended (delete_room_checked,
 * 0189). A hall with any history is archived, one with none deleted (0190).
 * Null when it isn't this venue's.
 */
export async function deleteRoomChecked(venueId: string, roomId: string, client: SupabaseClient): Promise<DeleteRoomResult | null> {
  const { data, error } = await client.rpc("delete_room_checked", { p_venue_id: venueId, p_room_id: roomId });
  if (error) throw error;
  return (data as DeleteRoomResult | null) ?? null;
}

/** Seated guests a change to this table type would unseat (0076): those on seats above `seats`, or all when deleting (`null`). */
export async function seatsAffectedByTableType(tableTypeId: string, seats: number | null): Promise<number> {
  const { data, error } = await resolveSupabaseClient().rpc("seats_affected_by_table_type", {
    p_table_type_id: tableTypeId,
    p_seats: seats,
  });
  if (error) throw error;
  return (data as number) ?? 0;
}
