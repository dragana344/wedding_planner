import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { submitRsvpBySlug } from "@/lib/couple/rsvp";
import { StaleGuestListError, applyAnswer, prepareAnswer } from "@/lib/couple/rsvp-answers";

// 0235: a "new guest" created from an answer decided on a guest list that has
// changed since is refused (RA004 -> StaleGuestListError), so two answers under
// the same new name at the same moment make one guest, not two.
//
// Since klient-feedback the shared link never creates a guest by itself (an
// unlisted name waits in "Да се провери"), so submitRsvpBySlug no longer
// reaches this path: the race is tested on applyAnswer with `seenGuests`, and
// the shared link's own behaviour (no guest, two waiting answers) on
// submitRsvpBySlug.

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

describe("a new guest from answers decided on the same guest list at once (0235)", () => {
  it("makes one guest, the other answer is told the list changed, every time", async () => {
    for (let round = 0; round < 8; round++) {
      const fullName = `Истовремен Гостин ${round}`;
      const { count } = await admin.from("event_guests").select("id", { count: "exact", head: true }).eq("event_id", eventId);
      const answer = await prepareAnswer(eventId, { status: "declined", partySize: 1 });
      const apply = () =>
        applyAnswer(eventId, { newGuestName: fullName }, answer, {
          viaLink: true,
          record: { source: "shared", fullName, phone: null, match: "new" },
          seenGuests: count ?? 0,
        });
      const results = await Promise.allSettled([apply(), apply()]);
      const { data } = await admin.from("event_guests").select("id").eq("event_id", eventId).eq("full_name", fullName);
      expect({ round, guests: data!.length }).toEqual({ round, guests: 1 });
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const refused = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(refused?.reason).toBeInstanceOf(StaleGuestListError);
    }
  });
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
