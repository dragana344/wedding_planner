import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";

// 0207: the reports' guest number for an event (event_final_guests, 0187)
// falls back to the confirmed guests when no menu numbers were sent. The
// erasure (retention or request) deletes those guests, so the number is kept
// on the event first and the report keeps showing it.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let venueId: string;

async function eventWithGuests(name: string, estimate: number): Promise<string> {
  const id = (
    await admin.from("events").insert({ venue_id: venueId, couple_names: name, event_date: "2026-01-10", guest_count_estimate: estimate }).select("id").single()
  ).data!.id;
  const { error } = await admin.from("event_guests").insert([
    { event_id: id, full_name: "Ана", rsvp_status: "confirmed", party_size: 2 },
    { event_id: id, full_name: "Бојан", rsvp_status: "confirmed", party_size: 3 },
    { event_id: id, full_name: "Вера", rsvp_status: "declined", party_size: 4 },
  ]);
  if (error) throw error;
  return id;
}

async function finalGuests(id: string, estimate: number) {
  const { data, error } = await admin.rpc("event_final_guests", { p_event_id: id, p_estimate: estimate });
  if (error) throw error;
  return (data as { guests: number; source: string }[])[0];
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Final Guests Erasure Venue" }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("report guest number after erasure (0207)", () => {
  it("before erasure: the confirmed guests count", async () => {
    const id = await eventWithGuests("Before", 100);
    expect(await finalGuests(id, 100)).toMatchObject({ guests: 5, source: "confirmed" });
  });

  it("after a retention erasure the confirmed count is kept, not the estimate", async () => {
    const id = await eventWithGuests("Retention", 100);
    const { error } = await admin.rpc("erase_event_personal_data", { p_event_id: id, p_reason: "retention" });
    expect(error).toBeNull();
    expect((await admin.from("event_guests").select("id").eq("event_id", id)).data).toEqual([]);
    expect(await finalGuests(id, 100)).toMatchObject({ guests: 5, source: "confirmed" });
  });

  it("after a requested erasure too", async () => {
    const id = await eventWithGuests("Request", 100);
    await admin.rpc("erase_event_personal_data", { p_event_id: id, p_reason: "request" });
    expect(await finalGuests(id, 100)).toMatchObject({ guests: 5, source: "confirmed" });
  });

  it("an event with no confirmed guests still falls back to the estimate after erasure", async () => {
    const id = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Empty", event_date: "2026-01-11" }).select("id").single()).data!.id;
    await admin.rpc("erase_event_personal_data", { p_event_id: id, p_reason: "retention" });
    expect(await finalGuests(id, 40)).toMatchObject({ guests: 40, source: "estimate" });
  });
});
