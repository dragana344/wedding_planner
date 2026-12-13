import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { submitRsvpBySlug } from "@/lib/couple/rsvp";

// 0235: two answers through the shared link under the same new name at the
// same moment make one guest, not two. The match is decided in the app
// (lib/couple/rsvp-match.ts); the database refuses a "new guest" decided on a
// guest list that changed since, and the app decides again.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let venueId: string;
let eventId: string;
let slug: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Race Venue ${stamp}` }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Race & Test", event_date: "2027-10-01" }).select("id").single()).data!.id;
  slug = `race${stamp}`.slice(0, 20);
  const { error } = await admin.from("event_invitations").insert({ event_id: eventId, template_id: "classic", public_slug: slug });
  if (error) throw error;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("shared-link answers under the same new name at once (0235)", () => {
  it("make one guest, every time", async () => {
    for (let round = 0; round < 8; round++) {
      const fullName = `Истовремен Гостин ${round}`;
      const answers = await Promise.all([
        submitRsvpBySlug(slug, { fullName, status: "declined", partySize: 1 }, { ip: "203.0.113.10" }),
        submitRsvpBySlug(slug, { fullName, status: "declined", partySize: 1 }, { ip: "203.0.113.11" }),
      ]);
      const { data } = await admin.from("event_guests").select("id").eq("event_id", eventId).eq("full_name", fullName);
      expect({ round, guests: data!.length }).toEqual({ round, guests: 1 });
      expect(answers[0].guestId).toBe(answers[1].guestId);
    }
  });
});
