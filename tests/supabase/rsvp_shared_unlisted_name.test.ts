import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { submitRsvpBySlug } from "@/lib/couple/rsvp";

// The shared link never creates a guest by itself: an unlisted name waits in
// "Да се провери" for the couple, also when two answers arrive at once.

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

describe("shared-link answers under the same unlisted name at once", () => {
  it("add no guest: both wait for the couple", async () => {
    const fullName = "Непознат Истовремен";
    const answers = await Promise.all([
      submitRsvpBySlug(slug, { fullName, status: "declined", partySize: 1 }, { ip: "203.0.113.10" }),
      submitRsvpBySlug(slug, { fullName, status: "declined", partySize: 1 }, { ip: "203.0.113.11" }),
    ]);
    const { data: guests } = await admin.from("event_guests").select("id").eq("event_id", eventId).eq("full_name", fullName);
    expect(guests).toHaveLength(0);
    expect(answers.every((a) => a.guestId === null && a.answerId !== null)).toBe(true);
    const { data: waiting } = await admin.from("event_rsvp_answers").select("id").eq("event_id", eventId).eq("full_name", fullName).eq("review_state", "pending");
    expect(waiting).toHaveLength(2);
  });
});
