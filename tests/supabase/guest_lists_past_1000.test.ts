import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { listGuests } from "@/lib/couple/guests";
import { currentMenuNumbers } from "@/lib/couple/menu-submissions";
import { submitRsvpBySlug } from "@/lib/couple/rsvp";
import { getRoomSeating } from "@/lib/seating/seats";

// The API returns at most 1000 rows per request. The guest list, the menu
// numbers built on it and the shared link's name match read every guest,
// page by page, so an event past 1000 guests is never counted short.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const GUESTS = 1205;
let venueId: string;
let eventId: string;
let slug: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Big Venue ${stamp}` }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Big & Test", event_date: "2027-11-01" }).select("id").single()).data!.id;
  const menu = (await admin.from("menu_templates").insert({ venue_id: venueId, name: "Класично" }).select("id").single()).data!.id;
  await admin.from("event_menu_templates").insert({ event_id: eventId, menu_template_id: menu });
  // Enough guests for this event's package, whatever its default limit.
  await admin.from("event_feature_overrides").insert({ event_id: eventId, feature_key: "max_guests", enabled: true, limit_value: null });
  const rows = Array.from({ length: GUESTS }, (_, i) => ({ event_id: eventId, full_name: `Гостин ${String(i).padStart(4, "0")}`, rsvp_status: "confirmed", party_size: 1 }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("event_guests").insert(rows.slice(i, i + 500));
    if (error) throw error;
  }
  slug = `big${stamp}`.slice(0, 20);
  await admin.from("event_invitations").insert({ event_id: eventId, template_id: "classic", public_slug: slug });
}, 120_000);
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("guest lists past 1000 guests", () => {
  it("the guest list has every guest", async () => {
    expect((await listGuests(eventId)).length).toBe(GUESTS);
  });

  it("the menu numbers count every confirmed guest", async () => {
    expect((await currentMenuNumbers(eventId)).numbers.total).toBe(GUESTS);
  });

  it("the seating guest list has every guest", async () => {
    const roomId = (await admin.from("rooms").insert({ venue_id: venueId, name: "Голема сала" }).select("id").single()).data!.id;
    const { error } = await admin.from("event_rooms").insert({ event_id: eventId, room_id: roomId });
    if (error) throw error;
    expect((await getRoomSeating(eventId, roomId)).guests.length).toBe(GUESTS);
  });

  it("the shared link finds a guest past the first 1000 instead of adding a new one", async () => {
    const last = `Гостин ${String(GUESTS - 1).padStart(4, "0")}`;
    const { data: before } = await admin.from("event_guests").select("id").eq("event_id", eventId).eq("full_name", last).single();
    const r = await submitRsvpBySlug(slug, { fullName: last, status: "declined", partySize: 1 });
    expect(r.guestId).toBe(before!.id);
    expect((await admin.from("event_guests").select("id", { count: "exact", head: true }).eq("event_id", eventId)).count).toBe(GUESTS);
  });
});
