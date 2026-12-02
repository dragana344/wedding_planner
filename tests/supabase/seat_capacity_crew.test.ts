import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { getEventSummary } from "@/lib/couple/dashboard";
import { listEventsWithDetails } from "@/lib/venue/events";

// The seat capacity shown against the guest count leaves out the crew table
// (0143: the band/photographer table, "not a guest table").

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let venueId: string;
let eventId: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Crew Capacity Venue" }).select("id").single()).data!.id;
  const roomId = (await admin.from("rooms").insert({ venue_id: venueId, name: "Сала" }).select("id").single()).data!.id;
  const tt = (await admin.from("table_types").insert({ room_id: roomId, name: "Кружна 10", shape: "round", seats: 10, width_cm: 150, length_cm: 150, quantity: 10 }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Crew & Test", event_date: "2028-01-15" }).select("id").single()).data!.id;
  await admin.from("event_rooms").insert({ event_id: eventId, room_id: roomId });
  const rows = (["guest", "guest", "head", "couple", "crew"] as const).map((role, i) => ({
    event_id: eventId, room_id: roomId, element_type: "table", table_type_id: tt, table_role: role, x_cm: i * 300, y_cm: 0, width_cm: 150, length_cm: 150,
  }));
  const { error } = await admin.from("event_layout_elements").insert(rows);
  if (error) throw error;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("seat capacity without the crew table", () => {
  it("the couple's summary counts guest, head and couple tables only", async () => {
    expect((await getEventSummary(eventId)).seatedCount).toBe(40);
  });
  it("the venue's event list too", async () => {
    const event = (await listEventsWithDetails(venueId, admin)).find((e) => e.id === eventId)!;
    expect(event.seatedCount).toBe(40);
  });
});
