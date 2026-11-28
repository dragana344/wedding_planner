import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";

export type FixedElementType = "wall" | "pillar" | "door" | "bar_fixed" | "entrance" | "wc" | "other";

export interface FixedElement {
  id: string;
  room_id: string;
  element_type: FixedElementType;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  height_cm: number;
  rotation_deg: number;
  label: string | null;
}

export interface FixedElementInput {
  room_id: string;
  element_type: FixedElementType;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  height_cm: number;
  label?: string | null;
}

const FIXED_ELEMENT_COLUMNS = "id, room_id, element_type, x_cm, y_cm, width_cm, height_cm, rotation_deg, label";

export async function listFixedElements(
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<FixedElement[]> {
  const { data, error } = await client
    .from("room_fixed_elements")
    .select(FIXED_ELEMENT_COLUMNS)
    .eq("room_id", roomId);
  if (error) throw error;
  return data;
}

export const FIXED_TYPE_COLORS: Record<FixedElementType, string> = {
  wall: "#525252",
  pillar: "#9CA3AF",
  door: "#A3A3A3",
  bar_fixed: "#78350F",
  entrance: "#0F766E",
  wc: "#64748B",
  other: "#737373",
};

export async function verifyLayoutLockPassword(
  venueId: string,
  password: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<boolean> {
  const { data, error } = await client.rpc("verify_venue_layout_password", {
    p_venue_id: venueId,
    p_password: password,
  });
  if (error) throw error;
  return data as boolean;
}

export async function setLayoutLockPassword(
  venueId: string,
  newPassword: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const { data, error } = await client.rpc("set_venue_layout_password", {
    p_venue_id: venueId,
    p_password: newPassword,
  });
  if (error) throw error;
  if (!data) throw new Error("Лозинката за распоредот не е зачувана. Обидете се повторно.");
}

export type LayoutElementType = "table" | "stage" | "dance_floor" | "bar_movable" | "music" | "photo_stage" | "other";

/** What a table is for (0073; 'crew' added 0143): only guest tables are
 * numbered "Маса N". */
export type TableRole = "guest" | "couple" | "head" | "crew";

export const TABLE_ROLE_LABELS: Record<TableRole, string> = {
  guest: "Маса",
  couple: "Маса на младенците",
  head: "Главна маса",
  crew: "Маса за музика и фотографи",
};

export const COUPLE_TABLE_COLOR = "#8B6CC9";
/** Always this color regardless of occupancy — the point is marking "not a
 * guest table" at a glance, same treatment as COUPLE_TABLE_COLOR, unlike the
 * head table which still uses occupancy coloring. */
export const CREW_TABLE_COLOR = "#9CA3AF";

export const FIXED_LABELS: Record<FixedElementType, string> = {
  wall: "Ѕид",
  pillar: "Столб",
  door: "Врата",
  bar_fixed: "Фиксен шанк",
  entrance: "Влез",
  wc: "WC",
  other: "Друго",
};

export const MOVABLE_LABELS: Record<LayoutElementType, string> = {
  table: "Маса",
  stage: "Бина",
  dance_floor: "Танц подиум",
  bar_movable: "Шанк",
  music: "Музика",
  photo_stage: "Бина за сликање",
  other: "Друго",
};

export const MOVABLE_TYPE_COLORS: Record<LayoutElementType, string> = {
  table: "#3B82F6",
  stage: "#1F2937",
  dance_floor: "#7C3AED",
  bar_movable: "#78350F",
  music: "#BE185D",
  photo_stage: "#B8913A",
  other: "#737373",
};

export interface RoomLayoutElement {
  id: string;
  room_id: string;
  element_type: LayoutElementType;
  table_type_id: string | null;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  length_cm: number;
  rotation_deg: number;
  label: string | null;
  created_at: string;
  /** Tables sharing this id are one group (0072). */
  group_id?: string | null;
  table_role?: TableRole;
  /** Round vs rectangular for a non-table ("other") element — a table's own
   * shape always comes from its table_type instead (0145). */
  shape?: "round" | "rectangular" | null;
}

export interface RoomLayoutElementInput {
  room_id: string;
  element_type: LayoutElementType;
  table_type_id?: string | null;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  length_cm: number;
  label?: string | null;
  table_role?: TableRole;
  shape?: "round" | "rectangular" | null;
}

const ROOM_LAYOUT_COLUMNS =
  "id, room_id, element_type, table_type_id, x_cm, y_cm, width_cm, length_cm, rotation_deg, label, created_at, group_id, table_role, shape";

export async function listRoomLayoutElements(
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<RoomLayoutElement[]> {
  const { data, error } = await client
    .from("room_layout_elements")
    .select(ROOM_LAYOUT_COLUMNS)
    .eq("room_id", roomId)
    // 0190: a table with booking history that left the plan stays only for those bookings.
    .is("archived_at", null)
    // id is a tiebreaker: rows added in the same bulk insert (e.g. demo
    // seeding) can share an identical created_at timestamp, and Postgres
    // does not guarantee a stable order across equal sort keys — without
    // this, table numbers could silently reshuffle between refetches.
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  return data;
}

/**
 * Assigns each table a stable, staff-facing number (1, 2, 3, ...) based on
 * the order it was first placed on the grid — not its current position — so
 * the number stays put as staff drag the table around later. Non-table
 * elements (stage, bar, dance floor) and the couple/head tables are never
 * numbered.
 */
export function numberTables(elements: RoomLayoutElement[]): Map<string, number> {
  const tables = elements
    .filter((el) => el.element_type === "table" && (el.table_role ?? "guest") === "guest")
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const numbers = new Map<string, number>();
  tables.forEach((el, i) => numbers.set(el.id, i + 1));
  return numbers;
}

// Floor-plan writes (0190): a manager route each (service role, audited),
// scoped to the venue's own hall. Staff only read the plan.

export type RoomElementKind = "movable" | "fixed";

/** Position, size or rotation of one element; a fixed element's depth is `height_cm`, a movable one's `length_cm`. */
export interface RoomElementPatch {
  x_cm?: number;
  y_cm?: number;
  width_cm?: number;
  length_cm?: number;
  height_cm?: number;
  rotation_deg?: number;
}

async function venueRoomId(venueId: string, roomId: string, client: SupabaseClient): Promise<boolean> {
  const { data, error } = await client.from("rooms").select("id").eq("id", roomId).eq("venue_id", venueId).maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** POST /api/venue/rooms/[id]/elements. Null when the hall isn't this venue's. */
export async function addRoomElementForVenue(
  venueId: string,
  kind: RoomElementKind,
  input: RoomLayoutElementInput | FixedElementInput,
  client: SupabaseClient,
): Promise<RoomLayoutElement | FixedElement | null> {
  if (!(await venueRoomId(venueId, input.room_id, client))) return null;
  const row: Record<string, unknown> = { ...input };
  const { data, error } = await client
    .from(kind === "fixed" ? "room_fixed_elements" : "room_layout_elements")
    .insert(row)
    .select(kind === "fixed" ? FIXED_ELEMENT_COLUMNS : ROOM_LAYOUT_COLUMNS)
    .single();
  if (error) throw error;
  return data as unknown as RoomLayoutElement | FixedElement;
}

/** PATCH /api/venue/rooms/[id]/elements/[elementId]: the element before and after; null when it isn't on this venue's hall's plan. */
export async function updateRoomElementForVenue(
  venueId: string,
  roomId: string,
  elementId: string,
  kind: RoomElementKind,
  patch: RoomElementPatch,
  client: SupabaseClient,
): Promise<{ before: RoomLayoutElement | FixedElement; after: RoomLayoutElement | FixedElement } | null> {
  if (!(await venueRoomId(venueId, roomId, client))) return null;
  const { length_cm, height_cm, ...shared } = patch;
  const update = kind === "fixed" ? { ...shared, ...(height_cm !== undefined ? { height_cm } : {}) } : { ...shared, ...(length_cm !== undefined ? { length_cm } : {}) };
  const table = kind === "fixed" ? "room_fixed_elements" : "room_layout_elements";
  const columns = kind === "fixed" ? FIXED_ELEMENT_COLUMNS : ROOM_LAYOUT_COLUMNS;
  let find = client.from(table).select(columns).eq("id", elementId).eq("room_id", roomId);
  if (kind === "movable") find = find.is("archived_at", null);
  const { data: before, error: findError } = await find.maybeSingle();
  if (findError) throw findError;
  if (!before) return null;
  const { data: after, error } = await client.from(table).update(update).eq("id", elementId).select(columns).single();
  if (error) throw error;
  return { before: before as unknown as RoomLayoutElement | FixedElement, after: after as unknown as RoomLayoutElement | FixedElement };
}

/** DELETE /api/venue/rooms/[id]/elements/[elementId]?kind=fixed: a wall, door etc. has no bookings, so it simply goes. */
export async function deleteFixedElementForVenue(
  venueId: string,
  roomId: string,
  elementId: string,
  client: SupabaseClient,
): Promise<FixedElement | null> {
  if (!(await venueRoomId(venueId, roomId, client))) return null;
  const { data, error } = await client.from("room_fixed_elements").delete().eq("id", elementId).eq("room_id", roomId).select(FIXED_ELEMENT_COLUMNS).maybeSingle();
  if (error) throw error;
  return data;
}

export type DeleteRoomElementResult =
  | { refused: string }
  | { room_id: string; element_type: LayoutElementType; table_role: TableRole; table_number: number | null; archived: boolean };

/**
 * One floor-plan element of this venue's hall (0189: manager route, service
 * role). Refused while a reservation that hasn't ended, or a live event's
 * seating, uses the table. A table with booking history is archived instead
 * (0190: `archived`). Null when it isn't this venue's.
 */
export async function deleteRoomElementChecked(
  venueId: string,
  elementId: string,
  client: SupabaseClient
): Promise<DeleteRoomElementResult | null> {
  const { data, error } = await client.rpc("delete_room_element_checked", { p_venue_id: venueId, p_element_id: elementId });
  if (error) throw error;
  return (data as DeleteRoomElementResult | null) ?? null;
}

export interface EventLayoutElement {
  id: string;
  event_id: string;
  room_id: string;
  element_type: LayoutElementType;
  table_type_id: string | null;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  length_cm: number;
  rotation_deg: number;
  label: string | null;
  /** Tables sharing this id are one group (0072). */
  group_id?: string | null;
  table_role?: TableRole;
  /** Round vs rectangular for a non-table ("other") element (0145). */
  shape?: "round" | "rectangular" | null;
}

export interface EventLayoutElementInput {
  event_id: string;
  room_id: string;
  element_type: LayoutElementType;
  table_type_id?: string | null;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  length_cm: number;
  label?: string | null;
  table_role?: TableRole;
  shape?: "round" | "rectangular" | null;
}

const EVENT_LAYOUT_COLUMNS =
  "id, event_id, room_id, element_type, table_type_id, x_cm, y_cm, width_cm, length_cm, rotation_deg, label, group_id, table_role, shape";

export async function listEventLayoutElements(
  eventId: string,
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement[]> {
  const { data, error } = await client
    .from("event_layout_elements")
    .select(EVENT_LAYOUT_COLUMNS)
    .eq("event_id", eventId)
    .eq("room_id", roomId);
  if (error) throw error;
  return data;
}

export async function addEventLayoutElement(
  input: EventLayoutElementInput,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement> {
  const { data, error } = await client
    .from("event_layout_elements")
    .insert(input)
    .select(EVENT_LAYOUT_COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export async function updateEventLayoutElementPosition(
  id: string,
  xCm: number,
  yCm: number,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement> {
  const { data, error } = await client
    .from("event_layout_elements")
    .update({ x_cm: xCm, y_cm: yCm })
    .eq("id", id)
    .select(EVENT_LAYOUT_COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export async function updateEventLayoutElementSize(
  id: string,
  widthCm: number,
  lengthCm: number,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement> {
  const { data, error } = await client
    .from("event_layout_elements")
    .update({ width_cm: widthCm, length_cm: lengthCm })
    .eq("id", id)
    .select(EVENT_LAYOUT_COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export async function updateEventLayoutElementRotation(
  id: string,
  rotationDeg: number,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement> {
  const { data, error } = await client
    .from("event_layout_elements")
    .update({ rotation_deg: rotationDeg })
    .eq("id", id)
    .select(EVENT_LAYOUT_COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export async function updateEventLayoutElementLabel(
  id: string,
  label: string | null,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement> {
  const { data, error } = await client
    .from("event_layout_elements")
    .update({ label })
    .eq("id", id)
    .select(EVENT_LAYOUT_COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export async function deleteEventLayoutElement(
  id: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const { error } = await client.from("event_layout_elements").delete().eq("id", id);
  if (error) throw error;
}

async function copyRoomLayoutToEvent(
  eventId: string,
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement[]> {
  const roomElements = await listRoomLayoutElements(roomId, client);
  if (roomElements.length === 0) return [];
  const { data, error } = await client
    .from("event_layout_elements")
    .insert(
      // Explicit, increasing created_at: one bulk insert would give every row
      // the same timestamp and scramble "Маса N" (numbered by created_at).
      roomElements.map((el, i) => ({
        created_at: new Date(Date.now() + i).toISOString(),
        event_id: eventId,
        room_id: roomId,
        element_type: el.element_type,
        table_type_id: el.table_type_id,
        x_cm: el.x_cm,
        y_cm: el.y_cm,
        width_cm: el.width_cm,
        length_cm: el.length_cm,
        rotation_deg: el.rotation_deg,
        label: el.label,
        group_id: el.group_id ?? null,
        table_role: el.table_role ?? "guest",
        shape: el.shape ?? null,
      }))
    )
    .select(EVENT_LAYOUT_COLUMNS);
  if (error) throw error;
  return data;
}

export async function initializeEventLayoutFromStandard(
  eventId: string,
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement[]> {
  // Atomic claim: two concurrent calls for the same event+room (e.g. two
  // overlapping requests to the couple's seating page) must not both copy
  // the standard layout in — that duplicates every element at identical
  // coordinates. Only the caller that flips layout_initialized_at from null
  // proceeds to copy; the loser just reads whatever is there.
  const { data: claimed, error: claimError } = await client
    .from("event_rooms")
    .update({ layout_initialized_at: new Date().toISOString() })
    .eq("event_id", eventId)
    .eq("room_id", roomId)
    .is("layout_initialized_at", null)
    .select("room_id");
  if (claimError) throw claimError;

  if (!claimed || claimed.length === 0) {
    // Already claimed — either a concurrent call is copying right now, or
    // this room was initialized before. Either way, do not copy again.
    return listEventLayoutElements(eventId, roomId, client);
  }

  const existing = await listEventLayoutElements(eventId, roomId, client);
  if (existing.length > 0) return existing;
  return copyRoomLayoutToEvent(eventId, roomId, client);
}

export async function revertEventLayoutToStandard(
  eventId: string,
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement[]> {
  const { error: deleteError } = await client
    .from("event_layout_elements")
    .delete()
    .eq("event_id", eventId)
    .eq("room_id", roomId);
  if (deleteError) throw deleteError;
  return copyRoomLayoutToEvent(eventId, roomId, client);
}

export async function captureEventLayoutSnapshot(
  eventId: string,
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const elements = await listEventLayoutElements(eventId, roomId, client);
  const { data: event, error: fetchError } = await client
    .from("events")
    .select("layout_undo_snapshot")
    .eq("id", eventId)
    .single();
  if (fetchError) throw fetchError;
  const snapshotMap = (event.layout_undo_snapshot as Record<string, EventLayoutElement[]> | null) ?? {};
  const updatedSnapshotMap = { ...snapshotMap, [roomId]: elements };
  const { error } = await client.from("events").update({ layout_undo_snapshot: updatedSnapshotMap }).eq("id", eventId);
  if (error) throw error;
}

export async function undoEventLayout(
  eventId: string,
  roomId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventLayoutElement[]> {
  const { data: event, error: fetchError } = await client
    .from("events")
    .select("layout_undo_snapshot")
    .eq("id", eventId)
    .single();
  if (fetchError) throw fetchError;

  const snapshotMap = event.layout_undo_snapshot as Record<string, EventLayoutElement[]> | null;
  const snapshot = snapshotMap?.[roomId];
  if (!snapshot) {
    throw new Error("Нема што да се врати за овој настан.");
  }

  const { error: deleteError } = await client
    .from("event_layout_elements")
    .delete()
    .eq("event_id", eventId)
    .eq("room_id", roomId);
  if (deleteError) throw deleteError;

  let restored: EventLayoutElement[] = [];
  if (snapshot.length > 0) {
    const { data, error: insertError } = await client
      .from("event_layout_elements")
      .insert(
        // Same ids as before the edit, so seat assignments reattach (0070).
        snapshot.map((el, i) => ({
          id: el.id,
          created_at: new Date(Date.now() + i).toISOString(),
          event_id: eventId,
          room_id: roomId,
          element_type: el.element_type,
          table_type_id: el.table_type_id,
          x_cm: el.x_cm,
          y_cm: el.y_cm,
          width_cm: el.width_cm,
          length_cm: el.length_cm,
          rotation_deg: el.rotation_deg,
          label: el.label,
          group_id: el.group_id ?? null,
          table_role: el.table_role ?? "guest",
          shape: el.shape ?? null,
        }))
      )
      .select(EVENT_LAYOUT_COLUMNS);
    if (insertError) throw insertError;
    restored = data;
  }

  const remainingSnapshotMap = { ...snapshotMap };
  delete remainingSnapshotMap[roomId];
  const { error: clearError } = await client.from("events").update({ layout_undo_snapshot: remainingSnapshotMap }).eq("id", eventId);
  if (clearError) throw clearError;

  return restored;
}
