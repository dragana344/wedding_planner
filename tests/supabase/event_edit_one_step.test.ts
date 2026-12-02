import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { updateEvent } from "@/lib/venue/events";
import { eventActionCore } from "@/lib/admin/event-actions-core";

// 0209: the venue's event edit is one transaction (the date, rooms and menus
// with the self-edit switch, the type label and the RSVP deadline), and an
// event moved later has its left-alone deadline reset to the venue's default
// whoever moves it — the venue's edit and the admin's alike.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const ctx = { adminUserId: "00000000-0000-4000-8000-00000000ad09", requestId: "req-0209" };
let venueId: string;

async function newEvent(name: string, date: string, deadline: string | null): Promise<string> {
  const { data, error } = await admin
    .from("events")
    .insert({ venue_id: venueId, couple_names: name, event_date: date, start_time: "18:00", end_time: "23:00", rsvp_deadline: deadline })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

async function row(id: string) {
  return (await admin.from("events").select("event_date, rsvp_deadline, event_type_label").eq("id", id).single()).data!;
}

const base = {
  start_time: "18:00",
  end_time: "23:00",
  status: "confirmed" as const,
  guest_count_estimate: null,
  room_ids: [],
  added_menu_ids: [],
  removed_menu_ids: [],
  seating_self_edit_enabled: null,
};

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "One Step Venue", rsvp_deadline_days: 15 }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("the venue's event edit in one step (0209)", () => {
  it("a part that fails leaves the event as it was: no new date without the rest", async () => {
    const id = await newEvent("Атомично", "2028-05-10", null);
    const err = await updateEvent(
      id,
      venueId,
      // A deadline the database refuses (no 30 February) fails the second part.
      { ...base, couple_names: "Атомично", event_date: "2028-06-10", event_type: "other", event_type_label: "Јубилеј", rsvp_deadline: "2028-02-30" },
      admin,
    ).catch((e: unknown) => e);
    expect(err).toBeTruthy();
    expect(await row(id)).toMatchObject({ event_date: "2028-05-10", event_type_label: null });
  });

  it("moved later with the deadline left alone: the deadline goes back to the default, and the save says so", async () => {
    const id = await newEvent("Подоцна", "2028-05-10", "2028-04-20");
    const r = await updateEvent(id, venueId, { ...base, couple_names: "Подоцна", event_date: "2028-07-10", event_type: "wedding", rsvp_deadline: "2028-04-20" }, admin);
    expect(r.rsvpDeadlineReset).toBe(true);
    expect(await row(id)).toMatchObject({ event_date: "2028-07-10", rsvp_deadline: null });
  });

  it("a deadline the venue changes in the same save is kept", async () => {
    const id = await newEvent("Нов рок", "2028-05-11", "2028-04-20");
    const r = await updateEvent(id, venueId, { ...base, couple_names: "Нов рок", event_date: "2028-07-11", event_type: "wedding", rsvp_deadline: "2028-06-30" }, admin);
    expect(r.rsvpDeadlineReset).toBe(false);
    expect(await row(id)).toMatchObject({ event_date: "2028-07-11", rsvp_deadline: "2028-06-30" });
  });
});

describe("the admin's date change follows the same deadline rule (0209)", () => {
  it("moved later with a deadline now before the new default: reset", async () => {
    const id = await newEvent("Админ подоцна", "2028-05-12", "2028-04-20");
    await eventActionCore.update({ eventId: id, date: "2028-07-12", startTime: "18:00", endTime: "23:00", status: "confirmed" }, ctx);
    expect(await row(id)).toMatchObject({ event_date: "2028-07-12", rsvp_deadline: null });
  });

  it("a deadline still on or after the new default is kept", async () => {
    const id = await newEvent("Админ ок", "2028-05-13", "2028-05-01");
    await eventActionCore.update({ eventId: id, date: "2028-05-14", startTime: "18:00", endTime: "23:00", status: "confirmed" }, ctx);
    expect(await row(id)).toMatchObject({ event_date: "2028-05-14", rsvp_deadline: "2028-05-01" });
  });
});
