import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { getReminder, setReminder } from "@/lib/couple/reminders";
import { addDaysToIso, todayIn } from "@/lib/date";

// 0203 (group D 5a): when the event's date moves, the couple's reminder moves
// by the same number of days; if that time has passed it goes back to the
// default. The note stays until the couple next saves the reminder.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
let venueId: string;

beforeAll(async () => {
  const { data } = await admin.from("venues").insert({ name: "0203 Reminder Venue" }).select("id").single();
  venueId = data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

async function newEvent(eventDate: string) {
  const { data, error } = await admin
    .from("events")
    .insert({ venue_id: venueId, couple_names: "0203", event_date: eventDate, created_at: "2027-01-01T00:00:00Z" })
    .select("id")
    .single();
  if (error) throw error;
  return data!.id as string;
}

async function moveDate(eventId: string, eventDate: string) {
  const { error } = await admin.from("events").update({ event_date: eventDate }).eq("id", eventId);
  if (error) throw error;
}

async function row(eventId: string) {
  const { data } = await admin.from("event_reminders").select("send_at, status, date_change_note, sent_at, sent_count").eq("event_id", eventId).maybeSingle();
  return data ? { ...data, send_at: new Date(data.send_at).toISOString() } : null;
}

/** "YYYY-MM-DD" this many days from today. */
function daysFromNow(days: number): string {
  return addDaysToIso(todayIn(), days);
}

describe("0203: the reminder follows the event date", () => {
  it("moves a custom reminder by the same number of days and leaves a note", async () => {
    const id = await newEvent("2099-07-20");
    await admin.from("event_reminders").insert({ event_id: id, send_at: "2099-07-10T14:30:00Z" });

    await moveDate(id, "2099-07-27");
    expect(await row(id)).toMatchObject({ send_at: "2099-07-17T14:30:00.000Z", status: "scheduled", date_change_note: "moved" });
    expect(await getReminder(id)).toMatchObject({ sendAt: "2099-07-17T14:30:00.000Z", isDefault: false, dateChange: "moved" });

    // Earlier works the same way.
    await moveDate(id, "2099-07-13");
    expect(await row(id)).toMatchObject({ send_at: "2099-07-03T14:30:00.000Z", date_change_note: "moved" });
  });

  it("keeps the Skopje clock time across a clock change", async () => {
    const id = await newEvent("2099-10-20");
    // 16:30 in summer time (UTC+2).
    await admin.from("event_reminders").insert({ event_id: id, send_at: "2099-10-10T14:30:00Z" });
    await moveDate(id, "2099-11-19");
    // 30 days later, still 16:30 — now winter time (UTC+1).
    expect((await row(id))!.send_at).toBe("2099-11-09T15:30:00.000Z");
  });

  it("goes back to the default time when the moved time has already passed", async () => {
    const id = await newEvent(daysFromNow(60));
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString();
    await admin.from("event_reminders").insert({ event_id: id, send_at: soon });

    const newDate = daysFromNow(30);
    await moveDate(id, newDate);
    const { data: fallback } = await admin.rpc("default_reminder_at", { p_event_date: newDate });
    expect(await row(id)).toMatchObject({ send_at: new Date(fallback as string).toISOString(), status: "scheduled", date_change_note: "reset" });
    expect(await getReminder(id)).toMatchObject({ isDefault: true, dateChange: "reset" });

    // Back on the default it keeps following the date, still marked as the default.
    const later = daysFromNow(90);
    await moveDate(id, later);
    const { data: laterDefault } = await admin.rpc("default_reminder_at", { p_event_date: later });
    expect(await row(id)).toMatchObject({ send_at: new Date(laterDefault as string).toISOString(), date_change_note: "reset" });
  });

  it("0204: when even the default time has passed, the reminder is switched off — never left scheduled in the past for the next cron run", async () => {
    const id = await newEvent(daysFromNow(60));
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString();
    await admin.from("event_reminders").insert({ event_id: id, send_at: soon });

    // 10 days away: the moved time (45 days ago) and the default (5 days ago) are both in the past.
    const close = daysFromNow(10);
    await moveDate(id, close);
    const { data: closeDefault } = await admin.rpc("default_reminder_at", { p_event_date: close });
    expect(await row(id)).toMatchObject({ send_at: new Date(closeDefault as string).toISOString(), status: "cancelled", date_change_note: "too_close", sent_at: null });
    expect(await getReminder(id)).toMatchObject({ status: "cancelled", dateChange: "too_close", sentAt: null });
    // The cron's own question: nothing is due for this event.
    const { data: due } = await admin.rpc("due_event_reminders", { p_now: new Date().toISOString() });
    expect((due as { event_id: string }[]).map((d) => d.event_id)).not.toContain(id);

    // Still too close after another small move: the note stays.
    await moveDate(id, daysFromNow(12));
    expect(await row(id)).toMatchObject({ status: "cancelled", date_change_note: "too_close" });

    // Far enough away again: it was the date change that switched it off, not the couple, so it comes back on the default.
    const far = daysFromNow(90);
    await moveDate(id, far);
    const { data: farDefault } = await admin.rpc("default_reminder_at", { p_event_date: far });
    expect(await row(id)).toMatchObject({ send_at: new Date(farDefault as string).toISOString(), status: "scheduled", date_change_note: "reset" });
  });

  it("0204: the couple can still pick a new time for a reminder switched off as too close, or leave it off for good", async () => {
    const id = await newEvent(daysFromNow(60));
    await admin.from("event_reminders").insert({ event_id: id, send_at: new Date(Date.now() + 5 * 86_400_000).toISOString() });
    await moveDate(id, daysFromNow(10));
    expect((await getReminder(id)).dateChange).toBe("too_close");

    const sendAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect(await setReminder(id, { sendAt, enabled: true })).toMatchObject({ sendAt, status: "scheduled", dateChange: null });

    await moveDate(id, daysFromNow(1));
    expect((await getReminder(id)).dateChange).toBe("too_close");
    expect(await setReminder(id, { sendAt, enabled: false })).toMatchObject({ status: "cancelled", dateChange: null });
    // Switched off by the couple now: a later move leaves it off, quietly.
    await moveDate(id, daysFromNow(90));
    expect(await row(id)).toMatchObject({ status: "cancelled", date_change_note: null });
  });

  it("0204: a reminder the couple switched off stays off, without a note, when the date moves too close", async () => {
    const id = await newEvent(daysFromNow(60));
    await admin.from("event_reminders").insert({ event_id: id, send_at: new Date(Date.now() + 5 * 86_400_000).toISOString(), status: "cancelled" });
    await moveDate(id, daysFromNow(10));
    expect(await row(id)).toMatchObject({ status: "cancelled", date_change_note: null });
    expect((await getReminder(id)).dateChange).toBeNull();
  });

  it("does nothing when the couple never set a reminder: the default follows the date by itself", async () => {
    const id = await newEvent("2099-08-20");
    await moveDate(id, "2099-09-20");
    expect(await row(id)).toBeNull();
    expect(await getReminder(id)).toMatchObject({ sendAt: "2099-09-05T08:00:00.000Z", isDefault: true, dateChange: null });
  });

  it("leaves a sending reminder, and a sent one nobody was emailed by, alone, so nothing is sent twice", async () => {
    const sentNobody = await newEvent("2099-08-20");
    await admin.from("event_reminders").insert({ event_id: sentNobody, send_at: "2099-08-05T08:00:00Z", status: "sent", sent_at: "2099-08-05T08:05:00Z", sent_count: 0 });
    const sending = await newEvent("2099-08-20");
    await admin.from("event_reminders").insert({ event_id: sending, send_at: "2099-08-05T08:00:00Z", status: "sending" });

    await moveDate(sentNobody, "2099-09-20");
    await moveDate(sending, "2099-09-20");
    expect(await row(sentNobody)).toMatchObject({ send_at: "2099-08-05T08:00:00.000Z", status: "sent", date_change_note: null });
    expect(await row(sending)).toMatchObject({ send_at: "2099-08-05T08:00:00.000Z", status: "sending", date_change_note: null });
    const { data: due } = await admin.rpc("due_event_reminders", { p_now: "2099-09-10T08:00:00Z" });
    expect((due as { event_id: string }[]).map((r) => r.event_id)).not.toContain(sentNobody);
  });

  it("holds a reminder that was already sent (0219): not sent again by itself", async () => {
    const sent = await newEvent("2099-08-20");
    await admin.from("event_reminders").insert({ event_id: sent, send_at: "2099-08-05T08:00:00Z", status: "sent", sent_at: "2099-08-05T08:05:00Z", sent_count: 7 });
    await moveDate(sent, "2099-09-20");
    expect(await row(sent)).toMatchObject({ send_at: "2099-09-05T08:00:00.000Z", status: "cancelled", date_change_note: "moved_after_sent", sent_count: 7 });
    expect(await getReminder(sent)).toMatchObject({ status: "cancelled", dateChange: "moved_after_sent", sentCount: 7 });
    const { data: due } = await admin.rpc("due_event_reminders", { p_now: "2099-09-10T08:00:00Z" });
    expect((due as { event_id: string }[]).map((r) => r.event_id)).not.toContain(sent);
  });

  it("moves a switched-off reminder quietly and keeps it off", async () => {
    const id = await newEvent("2099-08-20");
    await admin.from("event_reminders").insert({ event_id: id, send_at: "2099-08-10T08:00:00Z", status: "cancelled" });
    await moveDate(id, "2099-08-25");
    expect(await row(id)).toMatchObject({ send_at: "2099-08-15T08:00:00.000Z", status: "cancelled", date_change_note: null });
    expect((await getReminder(id)).dateChange).toBeNull();
  });

  it("does not fire for an update that leaves the date as it was", async () => {
    const id = await newEvent("2099-07-20");
    await admin.from("event_reminders").insert({ event_id: id, send_at: "2099-07-10T14:30:00Z" });
    const { error } = await admin.from("events").update({ event_date: "2099-07-20", couple_names: "0203 renamed" }).eq("id", id);
    expect(error).toBeNull();
    expect(await row(id)).toMatchObject({ send_at: "2099-07-10T14:30:00.000Z", date_change_note: null });
  });

  it("drops the note when the couple saves the reminder, or switches it off", async () => {
    const id = await newEvent("2099-07-20");
    await admin.from("event_reminders").insert({ event_id: id, send_at: "2099-07-10T14:30:00Z" });
    await moveDate(id, "2099-07-27");
    expect((await getReminder(id)).dateChange).toBe("moved");

    const saved = await setReminder(id, { sendAt: "2099-07-18T08:00:00.000Z", enabled: true });
    expect(saved).toMatchObject({ sendAt: "2099-07-18T08:00:00.000Z", dateChange: null });
    expect((await row(id))!.date_change_note).toBeNull();

    await moveDate(id, "2099-07-28");
    expect((await getReminder(id)).dateChange).toBe("moved");
    const off = await setReminder(id, { sendAt: "2099-07-19T08:00:00.000Z", enabled: false });
    expect(off).toMatchObject({ status: "cancelled", dateChange: null });
    expect((await row(id))!.date_change_note).toBeNull();
  });
});
