import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { updateEventStatus } from "@/lib/venue/events";
import { eventActionCore } from "@/lib/admin/event-actions-core";
import { isUserFacingError } from "@/lib/api/handler";
import { EVENT_DATA_ERASED_MESSAGE } from "@/lib/couple/access";

// 0205: an event whose personal data is erased cannot be reopened, whichever
// way its status is changed (venue full edit, venue status-only, admin).

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const ctx = { adminUserId: "00000000-0000-4000-8000-00000000ad05", requestId: "req-0205" };
let venueId: string;

async function cancelledEvent(name: string, erased: boolean): Promise<string> {
  const id = (await admin.from("events").insert({ venue_id: venueId, couple_names: name, event_date: "2028-09-01" }).select("id").single()).data!.id;
  await admin.from("events").update({ status: "cancelled" }).eq("id", id);
  if (erased) await admin.from("events").update({ personal_data_erased_at: new Date().toISOString() }).eq("id", id);
  return id;
}

async function statusOf(id: string): Promise<string> {
  return (await admin.from("events").select("status").eq("id", id).single()).data!.status;
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "No Reopen Venue" }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("reopening an event whose data is erased (0205)", () => {
  it("the database refuses any write that sets a live status, with the message the venue sees", async () => {
    const id = await cancelledEvent("Erased A", true);
    for (const status of ["preparation", "confirmed", "in_progress"]) {
      const { error } = await admin.from("events").update({ status }).eq("id", id);
      expect(error?.code).toBe("P0001");
      expect(error?.message).toBe(EVENT_DATA_ERASED_MESSAGE);
    }
    expect(await statusOf(id)).toBe("cancelled");
  });

  it("the venue's status change is refused with a message the route shows as is", async () => {
    const id = await cancelledEvent("Erased B", true);
    const err = await updateEventStatus(id, venueId, "confirmed", admin).catch((e: unknown) => e);
    expect(isUserFacingError(err)).toBe(true);
    expect((err as Error).message).toBe(EVENT_DATA_ERASED_MESSAGE);
    expect(await statusOf(id)).toBe("cancelled");
  });

  it("the admin edit is refused the same way", async () => {
    const id = await cancelledEvent("Erased C", true);
    const err = await eventActionCore
      .update({ eventId: id, date: "2028-09-01", startTime: null, endTime: null, status: "confirmed" }, ctx)
      .catch((e: unknown) => e);
    expect(isUserFacingError(err)).toBe(true);
    expect((err as Error).message).toBe(EVENT_DATA_ERASED_MESSAGE);
    expect(await statusOf(id)).toBe("cancelled");
  });

  it("an erased event may still move between cancelled and completed", async () => {
    const id = await cancelledEvent("Erased D", true);
    await updateEventStatus(id, venueId, "completed", admin);
    expect(await statusOf(id)).toBe("completed");
    await updateEventStatus(id, venueId, "cancelled", admin);
    expect(await statusOf(id)).toBe("cancelled");
  });

  it("a cancelled event whose data is not erased can still be reopened", async () => {
    const id = await cancelledEvent("Kept E", false);
    await updateEventStatus(id, venueId, "confirmed", admin);
    expect(await statusOf(id)).toBe("confirmed");
  });
});
