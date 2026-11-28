// @vitest-environment node
//
// This suite exercises lib/venue/rooms.ts, which resolves a service-role
// Supabase client when `window` is undefined (see lib/supabase/resolve-client.ts).
// The project's default Vitest environment is jsdom (for component tests),
// which defines a global `window` and would otherwise force this suite onto
// the anon/browser client, failing on RLS. Overriding to the "node"
// environment for this file restores the intended Node-test-time behavior.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import {
  listRooms,
  createRoom as createRoomFor,
  listTableTypes,
  createTableType,
  updateTableTypeForVenue,
  deleteTableTypeForVenue,
  getRoomById,
  updateRoomForVenue,
  restoreRoomForVenue,
  listArchivedRooms,
  listRoomsWithSeatTotals,
  ROOM_MAP_URL_ERROR,
  deleteRoomChecked,
  type RoomPlaceInput,
} from "@/lib/venue/rooms";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

let venueId: string;
// 0190: the manager routes write with the service role.
const createRoom = (v: string, name: string, place: RoomPlaceInput = {}) => createRoomFor(v, name, place, admin);

describe("rooms data layer", () => {
  beforeAll(async () => {
    const { data } = await admin.from("venues").insert({ name: "Rooms Test Venue" }).select().single();
    venueId = data!.id;
  });

  afterAll(async () => {
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("creates and lists rooms for a venue", async () => {
    await createRoom(venueId, "Garden");
    const rooms = await listRooms(venueId);
    expect(rooms.some((r) => r.name === "Garden")).toBe(true);
  });

  it("upserts a table type and lists it by room", async () => {
    const room = await createRoom(venueId, "Indoor Hall");
    await createTableType(venueId, {
      room_id: room.id,
      name: "Round-10",
      shape: "round",
      seats: 10,
      width_cm: 150,
      length_cm: 150,
      quantity: 12,
    }, admin);
    const tableTypes = await listTableTypes(room.id);
    expect(tableTypes).toHaveLength(1);
    expect(tableTypes[0].quantity).toBe(12);
  });

  it("fetches a single room by id", async () => {
    const room = await createRoom(venueId, "Rooftop");
    const found = await getRoomById(room.id);
    expect(found?.id).toBe(room.id);
    expect(found?.venue_id).toBe(venueId);

    const missing = await getRoomById("00000000-0000-0000-0000-000000000000");
    expect(missing).toBeNull();
  });

  it("renames a room", async () => {
    const room = await createRoom(venueId, "Old Name");
    const renamed = await updateRoomForVenue(venueId, room.id, { name: "New Name" }, admin);
    expect(renamed?.before.name).toBe("Old Name");
    expect(renamed?.after.name).toBe("New Name");
    // Another venue's hall: not found.
    expect(await updateRoomForVenue("00000000-0000-0000-0000-000000000000", room.id, { name: "X" }, admin)).toBeNull();

    const found = await getRoomById(room.id);
    expect(found?.name).toBe("New Name");
  });

  it("keeps a room's address and map link, and rejects a map link that isn't a web link (0157)", async () => {
    const room = await createRoom(venueId, "Terrace", { address: "  Водно бб, Скопје ", map_url: "https://maps.example/t" });
    expect(room.address).toBe("Водно бб, Скопје");
    expect(room.map_url).toBe("https://maps.example/t");

    const plain = await createRoom(venueId, "Plain");
    expect(plain.address).toBeNull();
    expect(plain.map_url).toBeNull();

    const updated = await updateRoomForVenue(venueId, room.id, { name: "Terrace 2", address: "", map_url: "" }, admin);
    expect(updated?.after).toMatchObject({ name: "Terrace 2", address: null, map_url: null });

    await expect(createRoom(venueId, "Bad", { map_url: "javascript:alert(1)" })).rejects.toThrow(ROOM_MAP_URL_ERROR);
    await expect(updateRoomForVenue(venueId, room.id, { map_url: "data:text/html,x" }, admin)).rejects.toThrow(ROOM_MAP_URL_ERROR);
  });

  it("updates and deletes a table type", async () => {
    const room = await createRoom(venueId, "Ballroom");
    const created = (await createTableType(venueId, {
      room_id: room.id,
      name: "Round-8",
      shape: "round",
      seats: 8,
      width_cm: 150,
      length_cm: 150,
      quantity: 5,
    }, admin))!;

    const updated = await updateTableTypeForVenue(venueId, created.id, {
      name: "Round-8 Updated",
      shape: "round",
      seats: 8,
      width_cm: 150,
      length_cm: 150,
      quantity: 10,
    }, admin);
    expect(updated?.before.quantity).toBe(5);
    expect(updated?.after.name).toBe("Round-8 Updated");
    expect(updated?.after.quantity).toBe(10);

    expect(await deleteTableTypeForVenue(venueId, created.id, admin)).toMatchObject({ room_id: room.id });
    const remaining = await listTableTypes(room.id);
    expect(remaining.some((t) => t.id === created.id)).toBe(false);
  });

  it("deletes a room", async () => {
    const room = await createRoom(venueId, "Temporary Room");
    expect(await deleteRoomChecked(venueId, room.id, admin)).toMatchObject({ result: "deleted", name: "Temporary Room", past_events: 0, past_reservations: 0 });
    const found = await getRoomById(room.id);
    expect(found).toBeNull();
  });

  it("archives a room with any history instead of deleting it, and restores it (0190)", async () => {
    const room = await createRoom(venueId, "Old Hall");
    // A cancelled reservation from last year is history too.
    const { error } = await admin.from("reservations").insert({
      venue_id: venueId, room_id: room.id, guest_name: "Г", phone: "070000000", date: "2025-01-10", start_time: "19:00", end_time: "22:00",
      party_size: 2, status: "cancelled", server_name: "Тест",
    });
    expect(error).toBeNull();
    expect(await deleteRoomChecked(venueId, room.id, admin)).toMatchObject({ result: "archived", name: "Old Hall", past_reservations: 1 });
    const kept = await getRoomById(room.id);
    expect(kept?.archived_at).toBeTruthy();
    // Still named on past events (listRooms), hidden from pickers (seat totals), listed for "Врати".
    expect((await listRooms(venueId)).some((r) => r.id === room.id)).toBe(true);
    expect((await listRoomsWithSeatTotals(venueId)).some((r) => r.id === room.id)).toBe(false);
    expect((await listArchivedRooms(venueId)).map((r) => r.id)).toContain(room.id);
    expect((await admin.from("reservations").select("id").eq("room_id", room.id)).data).toHaveLength(1);

    expect(await restoreRoomForVenue(venueId, room.id, admin)).toMatchObject({ id: room.id, archived_at: null });
    expect(await restoreRoomForVenue(venueId, room.id, admin)).toBeNull(); // not archived any more
    expect((await listRoomsWithSeatTotals(venueId)).some((r) => r.id === room.id)).toBe(true);
  });
});
