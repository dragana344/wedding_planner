import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { eventActionCore } from "@/lib/admin/event-actions-core";

// 0206: the admin's access extension (couple_access_extended_until, 0170) is
// never before the event date. Moving the event past it drops the extension,
// so the normal end (event date + 6 months) applies again and the retention
// cron cannot erase a future event.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const ctx = { adminUserId: "00000000-0000-4000-8000-00000000ad06", requestId: "req-0206" };
let venueId: string;

async function extendedEvent(date: string, extendedUntil: string): Promise<string> {
  return (
    await admin
      .from("events")
      .insert({ venue_id: venueId, couple_names: "Ext & Test", event_date: date, couple_access_extended_until: extendedUntil })
      .select("id")
      .single()
  ).data!.id;
}

async function accessEnd(id: string): Promise<string> {
  return (await admin.rpc("event_access_end", { p_event_id: id })).data as string;
}

async function extendedUntil(id: string): Promise<string | null> {
  return (await admin.from("events").select("couple_access_extended_until").eq("id", id).single()).data!.couple_access_extended_until;
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Extension Follows Date Venue" }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("access extension when the event date moves (0206)", () => {
  it("moving the event past the extension drops it: the normal 6-month end applies", async () => {
    const id = await extendedEvent("2027-05-01", "2027-12-31");
    await admin.from("events").update({ event_date: "2028-03-01" }).eq("id", id);
    expect(await extendedUntil(id)).toBeNull();
    expect(await accessEnd(id)).toBe("2028-09-01");
    const { data: rows } = await admin
      .from("audit_log")
      .select("actor_type, action, venue_id, target_id, details")
      .eq("event_id", id)
      .eq("action", "couple_access_extension_dropped");
    expect(rows).toEqual([
      {
        actor_type: "system",
        action: "couple_access_extension_dropped",
        venue_id: venueId,
        target_id: id,
        details: { extended_until: "2027-12-31", old_event_date: "2027-05-01", new_event_date: "2028-03-01" },
      },
    ]);
  });

  it("the admin's date change does the same", async () => {
    const id = await extendedEvent("2027-05-02", "2027-12-31");
    await eventActionCore.update({ eventId: id, date: "2028-03-02", startTime: "18:00", endTime: "23:00", status: "confirmed" }, ctx);
    expect(await extendedUntil(id)).toBeNull();
    expect(await accessEnd(id)).toBe("2028-09-02");
  });

  it("an extension still on or after the new date is kept", async () => {
    const id = await extendedEvent("2027-05-03", "2028-12-31");
    await admin.from("events").update({ event_date: "2028-03-03" }).eq("id", id);
    expect(await extendedUntil(id)).toBe("2028-12-31");
    expect((await admin.from("audit_log").select("id").eq("event_id", id).eq("action", "couple_access_extension_dropped")).data).toEqual([]);
    const sameDay = await extendedEvent("2027-05-04", "2028-03-04");
    await admin.from("events").update({ event_date: "2028-03-04" }).eq("id", sameDay);
    expect(await extendedUntil(sameDay)).toBe("2028-03-04");
  });

  it("moving the event earlier never touches the extension", async () => {
    const id = await extendedEvent("2027-05-05", "2027-12-31");
    await admin.from("events").update({ event_date: "2027-04-01" }).eq("id", id);
    expect(await extendedUntil(id)).toBe("2027-12-31");
  });
});
