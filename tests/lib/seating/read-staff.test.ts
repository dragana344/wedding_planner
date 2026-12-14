import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getRoomSeatingForStaff, readRoomTables, STAFF_OCCUPIED_LABEL } from "@/lib/seating/read";

// The restaurant gets no guest list by name (0210): staff's seating read keeps
// the seats, never a name, an id or a flag that would carry one.

function client(seatRows: unknown[]) {
  const rpc = vi.fn(async (fn: string) => {
    if (fn === "event_room_tables_for_staff") return { data: [{ element_id: "t1", label: null, ord: 1, capacity: 4 }], error: null };
    if (fn === "event_seat_list") return { data: seatRows, error: null };
    return { data: [{ guest_id: "g9", full_name: "Ана Петровска", rsvp_status: "declined", party_size: 1, seats_taken: 1 }], error: null };
  });
  return { rpc, supabase: { rpc } as unknown as SupabaseClient };
}

describe("getRoomSeatingForStaff", () => {
  it("shows a taken seat as «Зафатено» with no guest id or name, even if the database still sent them", async () => {
    const { supabase } = client([
      { element_id: "t1", seat_number: 1, guest_id: "g1", display_name: "Ана Петровска" },
      { element_id: "t1", seat_number: 2, guest_id: null, display_name: "Баба Марија" },
      { element_id: "t1", seat_number: 3, guest_id: null, display_name: "Зафатено" },
    ]);
    const out = await getRoomSeatingForStaff(supabase, "e1", "r1");
    expect(out.seats).toEqual([1, 2, 3].map((n) => ({ elementId: "t1", seatNumber: n, guestId: null, guestName: null, displayName: STAFF_OCCUPIED_LABEL })));
    expect(JSON.stringify(out)).not.toMatch(/Ана|Баба|g1/);
  });

  it("returns no guest list and no flags, and never asks for the name-bearing flags", async () => {
    const { supabase, rpc } = client([]);
    const out = await getRoomSeatingForStaff(supabase, "e1", "r1");
    expect(out.guests).toEqual([]);
    expect(out.flags).toEqual([]);
    expect(rpc.mock.calls.map((c) => c[0])).not.toContain("event_seat_guest_flags");
  });
});

describe("readRoomTables", () => {
  it("reads only the tables, never the seat list", async () => {
    const { supabase, rpc } = client([]);
    expect(await readRoomTables(supabase, "e1", "r1", "event_room_tables_for_staff")).toEqual([{ elementId: "t1", label: null, number: 1, capacity: 4 }]);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["event_room_tables_for_staff"]);
  });
});
