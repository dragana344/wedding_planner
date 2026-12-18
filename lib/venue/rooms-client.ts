// Browser-side calls to the manager routes for halls, floor plans and table
// types (0189, 0190): staff only read these, so every change goes through
// the server with the manager's token and is audited there. No
// "server-only": imported from "use client" components.
import { post } from "@/lib/venue/events-client";
import type { FixedElement, FixedElementType, LayoutElementType, RoomElementPatch, RoomLayoutElement, TableRole } from "@/lib/venue/floorplan";
import type { Room, RoomPlaceInput, TableType, TableTypeInput } from "@/lib/venue/rooms";
import type { RoomPreset, SnapshotElement } from "@/lib/venue/room-presets";

export async function createRoomViaApi(name: string, place: RoomPlaceInput, managerToken: string | null): Promise<Room> {
  const { room } = await post<{ room: Room }>("/api/venue/rooms", "POST", { name, ...place }, managerToken);
  return room;
}

/** Name, address and map link, or the size (`width_cm`/`height_cm`). */
export async function updateRoomViaApi(
  roomId: string,
  patch: RoomPlaceInput & { name?: string; width_cm?: number; height_cm?: number },
  managerToken: string | null,
): Promise<Room> {
  const { room } = await post<{ room: Room }>(`/api/venue/rooms/${roomId}`, "PATCH", patch, managerToken);
  return room;
}

/** "archived" when the hall has history (it stays on past events, 0190), else "deleted". */
export async function deleteRoomViaApi(roomId: string, managerToken: string | null): Promise<"archived" | "deleted"> {
  const { result } = await post<{ result: "archived" | "deleted" }>(`/api/venue/rooms/${roomId}`, "DELETE", undefined, managerToken);
  return result;
}

/** Opens the fixed layout for this manager login; the owner needs no PIN. */
export async function unlockLayoutViaApi(password: string | null, managerToken: string | null): Promise<void> {
  await post("/api/venue/layout-unlock", "POST", password === null ? {} : { password }, managerToken);
}

export async function restoreRoomViaApi(roomId: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/rooms/${roomId}/restore`, "POST", undefined, managerToken);
}

export async function createTableTypeViaApi(input: TableTypeInput, managerToken: string | null): Promise<TableType> {
  const { room_id, ...body } = input;
  const { tableType } = await post<{ tableType: TableType }>(`/api/venue/rooms/${room_id}/table-types`, "POST", body, managerToken);
  return tableType;
}

export async function updateTableTypeViaApi(tableTypeId: string, input: TableTypeInput, managerToken: string | null): Promise<TableType> {
  const { room_id, ...body } = input;
  const { tableType } = await post<{ tableType: TableType }>(`/api/venue/rooms/${room_id}/table-types/${tableTypeId}`, "PATCH", body, managerToken);
  return tableType;
}

export async function deleteTableTypeViaApi(roomId: string, tableTypeId: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/rooms/${roomId}/table-types/${tableTypeId}`, "DELETE", undefined, managerToken);
}

export type NewRoomElement =
  | { kind: "fixed"; element_type: FixedElementType; x_cm: number; y_cm: number; width_cm: number; height_cm: number; label?: string | null }
  | {
      kind: "movable";
      element_type: LayoutElementType;
      table_type_id?: string | null;
      x_cm: number;
      y_cm: number;
      width_cm: number;
      length_cm: number;
      label?: string | null;
      table_role?: TableRole;
      shape?: "round" | "rectangular" | null;
    };

/** One new element on the hall's plan (kept for "Врати"). */
export async function addRoomElementViaApi(roomId: string, element: NewRoomElement, managerToken: string | null): Promise<RoomLayoutElement | FixedElement> {
  const { element: created } = await post<{ element: RoomLayoutElement | FixedElement }>(`/api/venue/rooms/${roomId}/elements`, "POST", element, managerToken);
  return created;
}

/** Moved, resized or rotated (kept for "Врати"). */
export async function updateRoomElementViaApi(
  roomId: string,
  elementId: string,
  kind: "fixed" | "movable",
  patch: RoomElementPatch,
  managerToken: string | null,
): Promise<void> {
  await post(`/api/venue/rooms/${roomId}/elements/${elementId}`, "PATCH", { kind, ...patch }, managerToken);
}

/** A table with booking history is archived instead of deleted (`archived`, 0190). */
export async function deleteRoomElementViaApi(
  roomId: string,
  elementId: string,
  managerToken: string | null,
  kind: "fixed" | "movable" = "movable",
): Promise<{ archived?: boolean }> {
  return post(`/api/venue/rooms/${roomId}/elements/${elementId}${kind === "fixed" ? "?kind=fixed" : ""}`, "DELETE", undefined, managerToken);
}

/** One undo/redo step of the room floor plan; the room's elements after it. */
export function roomLayoutStepViaApi(
  roomId: string,
  step: "undo" | "redo",
  managerToken: string | null,
): Promise<{ elements: RoomLayoutElement[]; fixed: FixedElement[] }> {
  return post(`/api/venue/rooms/${roomId}/layout-history`, "POST", { step }, managerToken);
}

export async function loadRoomPresetViaApi(roomId: string, presetId: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/rooms/${roomId}/presets/${presetId}/load`, "POST", undefined, managerToken);
}

/** Saves the hall's current plan under `name` — or `elements` (the event wizard's new plan). */
export async function saveRoomPresetViaApi(
  roomId: string,
  name: string,
  managerToken: string | null,
  elements?: SnapshotElement[],
): Promise<RoomPreset> {
  const { preset } = await post<{ preset: RoomPreset }>(`/api/venue/rooms/${roomId}/presets`, "POST", { name, elements }, managerToken);
  return preset;
}
