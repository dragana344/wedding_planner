// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// 0219: a second reminder when the date moves after the first one was sent,
// "Прати сега" for a held reminder, and the heads-up to every full-access
// organizer. Email goes through a fake transport, never Resend.
const mail = vi.hoisted(() => ({ configured: true, sent: [] as { to: string; subject: string; text: string }[], failTo: new Set<string>() }));
vi.mock("@/lib/email", () => ({
  emailConfigured: () => mail.configured,
  sendEmail: async (email: { to: string; subject: string; text: string }) => {
    if (mail.failTo.has(email.to)) throw new Error("Resend responded 500");
    mail.sent.push(email);
  },
}));

import { getReminder, reminderNoticeFor, runDueReminders, sendReminderNow, setReminder } from "@/lib/couple/reminders";
import { runReminderHeadsUps } from "@/lib/couple/reminder-heads-up";
import { addDaysToIso, todayIn } from "@/lib/date";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let venueId: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "0219 Venue" }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});
beforeEach(() => {
  mail.configured = true;
  mail.sent.length = 0;
  mail.failTo.clear();
});

function daysFromNow(days: number): string {
  return addDaysToIso(todayIn(), days);
}
async function newEvent(fields: Record<string, unknown> = {}) {
  const { data, error } = await admin
    .from("events")
    .insert({ venue_id: venueId, couple_names: "Ана и Марко", event_date: daysFromNow(60), created_at: "2020-01-01T00:00:00Z", ...fields })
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
  const { data } = await admin
    .from("event_reminders")
    .select("send_at, status, date_change_note, sent_at, sent_count, confirmed_send_at, heads_up_emailed_for")
    .eq("event_id", eventId)
    .maybeSingle();
  return data ? { ...data, send_at: new Date(data.send_at).toISOString() } : null;
}
/** An event whose reminder was really sent (7 guests emailed) a while ago. */
async function sentEvent(fields: Record<string, unknown> = {}) {
  const id = await newEvent(fields);
  await admin.from("event_reminders").insert({
    event_id: id,
    send_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    status: "sent",
    sent_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    sent_count: 7,
    confirmed_send_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    heads_up_emailed_for: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  });
  return id;
}
async function stamped(eventId: string) {
  const { data } = await admin.from("event_guests").select("full_name, reminder_sent_at").eq("event_id", eventId);
  return Object.fromEntries((data ?? []).map((g) => [g.full_name, g.reminder_sent_at !== null]));
}

describe("0219 trigger: the date moves after the reminder was sent", () => {
  it("holds it as moved_after_sent with the new default time, keeping sent_at and sent_count", async () => {
    const id = await sentEvent();
    const before = await row(id);
    const target = daysFromNow(90);
    await moveDate(id, target);
    const { data: def } = await admin.rpc("default_reminder_at", { p_event_date: target });
    expect(await row(id)).toMatchObject({
      send_at: new Date(def as string).toISOString(),
      status: "cancelled",
      date_change_note: "moved_after_sent",
      sent_count: 7,
      sent_at: before!.sent_at,
      confirmed_send_at: null,
      heads_up_emailed_for: null,
    });
    const { data: dueNow } = await admin.rpc("due_event_reminders", { p_now: new Date(Date.now() + 365 * 86_400_000).toISOString() });
    expect((dueNow as { event_id: string }[]).map((d) => d.event_id)).not.toContain(id);
  });

  it("(ii) a further date move leaves the hold as it is", async () => {
    const id = await sentEvent();
    await moveDate(id, daysFromNow(90));
    const held = await row(id);
    await moveDate(id, daysFromNow(120));
    expect(await row(id)).toEqual(held);
  });

  it("does nothing when the new date is in the past, or the event is cancelled", async () => {
    const past = await sentEvent();
    const before = await row(past);
    await moveDate(past, daysFromNow(-5));
    expect(await row(past)).toEqual(before);
    const cancelled = await sentEvent({ status: "cancelled" });
    const before2 = await row(cancelled);
    await moveDate(cancelled, daysFromNow(90));
    expect(await row(cancelled)).toEqual(before2);
  });

  it("(iii) sent with nobody emailed, and sending, stay as they were", async () => {
    const none = await newEvent();
    await admin.from("event_reminders").insert({ event_id: none, send_at: new Date(Date.now() - 86_400_000).toISOString(), status: "sent", sent_at: new Date().toISOString(), sent_count: 0 });
    const sending = await newEvent();
    await admin.from("event_reminders").insert({ event_id: sending, send_at: new Date(Date.now() - 86_400_000).toISOString(), status: "sending" });
    const [b1, b2] = [await row(none), await row(sending)];
    await moveDate(none, daysFromNow(90));
    await moveDate(sending, daysFromNow(90));
    expect(await row(none)).toEqual(b1);
    expect(await row(sending)).toEqual(b2);
  });

  it("the note is only readable while the reminder is cancelled", async () => {
    const id = await sentEvent();
    await moveDate(id, daysFromNow(90));
    expect((await getReminder(id)).dateChange).toBe("moved_after_sent");
  });
});

describe("reminderNoticeFor: resend", () => {
  it("offers the second reminder while held, but not once the event is over", () => {
    const held = { sendAt: "2027-07-05T08:00:00.000Z", status: "cancelled" as const, isDefault: false, sentAt: "2027-06-01T08:00:00.000Z", sentCount: 7, dateChange: "moved_after_sent" as const, confirmed: false };
    expect(reminderNoticeFor(held, { now: new Date("2027-06-20T10:00:00Z"), eventDate: "2027-07-20", today: "2027-06-20" })).toEqual({ kind: "resend", sendAt: held.sendAt, reason: "date" });
    expect(reminderNoticeFor(held, { now: new Date("2027-07-21T10:00:00Z"), eventDate: "2027-07-20", today: "2027-07-21" })).toBeNull();
    expect(reminderNoticeFor({ ...held, status: "sent" }, { now: new Date("2027-06-20T10:00:00Z"), eventDate: "2027-07-20", today: "2027-06-20" })).toBeNull();
  });
});

describe("sendReminderNow", () => {
  it("sends a reminder held as too_close on the next cron run", async () => {
    const id = await newEvent();
    await moveDate(id, daysFromNow(10));
    expect(await row(id)).toMatchObject({ status: "cancelled", date_change_note: "too_close" });
    const now = new Date();
    const reminder = await sendReminderNow(id, now);
    expect(reminder).toMatchObject({ status: "scheduled", sendAt: now.toISOString(), dateChange: null, confirmed: false });
    expect(await row(id)).toMatchObject({ confirmed_send_at: null, heads_up_emailed_for: null });
    const { data: dueNow } = await admin.rpc("due_event_reminders", { p_now: new Date(now.getTime() + 60_000).toISOString() });
    expect((dueNow as { event_id: string }[]).map((d) => d.event_id)).toContain(id);
  });

  it("after a first send it clears the guests' stamps, so everyone is reminded again", async () => {
    const id = await sentEvent();
    await admin.from("event_guests").insert([
      { event_id: id, full_name: "Да", email: "afteryes@0219.example.mk", rsvp_status: "confirmed", reminder_sent_at: new Date().toISOString() },
      { event_id: id, full_name: "Не", email: "afterno@0219.example.mk", rsvp_status: "declined", reminder_sent_at: new Date().toISOString() },
    ]);
    await moveDate(id, daysFromNow(90));
    expect(await stamped(id)).toEqual({ Да: true, Не: true });
    await sendReminderNow(id);
    expect(await stamped(id)).toEqual({ Да: false, Не: false });
    expect(await row(id)).toMatchObject({ status: "scheduled", date_change_note: null, sent_count: 7 });
  });

  it("a held reminder that was never sent leaves the stamps alone", async () => {
    const id = await newEvent();
    await admin.from("event_guests").insert({ event_id: id, full_name: "Да", email: "y@0219.example.mk", rsvp_status: "confirmed", reminder_sent_at: new Date().toISOString() });
    await moveDate(id, daysFromNow(10));
    await sendReminderNow(id);
    expect(await stamped(id)).toEqual({ Да: true });
  });

  it("refuses in every other state", async () => {
    const message = "Нема потсетник што чека на одлука.";
    const none = await newEvent();
    await expect(sendReminderNow(none)).rejects.toThrow(message);
    const sent = await sentEvent();
    await expect(sendReminderNow(sent)).rejects.toThrow(message);
    const scheduled = await newEvent();
    await admin.from("event_reminders").insert({ event_id: scheduled, send_at: new Date(Date.now() + 5 * 86_400_000).toISOString(), status: "scheduled" });
    await expect(sendReminderNow(scheduled)).rejects.toThrow(message);
    const off = await newEvent();
    await admin.from("event_reminders").insert({ event_id: off, send_at: new Date(Date.now() + 5 * 86_400_000).toISOString(), status: "cancelled" });
    await expect(sendReminderNow(off)).rejects.toThrow(message);
    const sending = await newEvent();
    await admin.from("event_reminders").insert({ event_id: sending, send_at: new Date().toISOString(), status: "sending" });
    await expect(sendReminderNow(sending)).rejects.toThrow(message);
    // A second press right after the first finds nothing to decide.
    const held = await newEvent();
    await moveDate(held, daysFromNow(10));
    await sendReminderNow(held);
    await expect(sendReminderNow(held)).rejects.toThrow(message);
  });
});

describe("setReminder from moved_after_sent", () => {
  it("a chosen time schedules the second reminder and clears the stamps; switching off does not", async () => {
    const id = await sentEvent();
    await admin.from("event_guests").insert({ event_id: id, full_name: "Да", email: "y@0219.example.mk", rsvp_status: "confirmed", reminder_sent_at: new Date().toISOString() });
    await moveDate(id, daysFromNow(90));
    const off = await setReminder(id, { sendAt: new Date().toISOString(), enabled: false });
    expect(off).toMatchObject({ status: "cancelled", dateChange: null });
    expect(await stamped(id)).toEqual({ Да: true });

    const id2 = await sentEvent();
    await admin.from("event_guests").insert({ event_id: id2, full_name: "Да", email: "y@0219.example.mk", rsvp_status: "confirmed", reminder_sent_at: new Date().toISOString() });
    await moveDate(id2, daysFromNow(90));
    const sendAt = new Date(Date.now() + 5 * 86_400_000).toISOString();
    expect(await setReminder(id2, { sendAt, enabled: true })).toMatchObject({ status: "scheduled", sendAt, dateChange: null, sentCount: 7 });
    expect(await stamped(id2)).toEqual({ Да: false });
  });

  it("review: 'Не праќај' first, switching it on later still reaches everyone", async () => {
    const id = await sentEvent();
    await admin.from("event_guests").insert({ event_id: id, full_name: "Да", email: "y@0219.example.mk", rsvp_status: "confirmed", reminder_sent_at: new Date().toISOString() });
    await moveDate(id, daysFromNow(90));
    await setReminder(id, { sendAt: new Date().toISOString(), enabled: false });
    expect(await stamped(id)).toEqual({ Да: true });
    // The note is gone now, but the row still remembers the first send.
    await setReminder(id, { sendAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), enabled: true });
    expect(await stamped(id)).toEqual({ Да: false });
  });

  it("an ordinary reminder keeps the stamps, and a sent one still refuses", async () => {
    const id = await newEvent();
    await admin.from("event_guests").insert({ event_id: id, full_name: "Да", email: "y@0219.example.mk", rsvp_status: "confirmed", reminder_sent_at: new Date().toISOString() });
    await setReminder(id, { sendAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), enabled: true });
    expect(await stamped(id)).toEqual({ Да: true });
    const sent = await sentEvent();
    await expect(setReminder(sent, { sendAt: new Date(Date.now() + 86_400_000).toISOString(), enabled: true })).rejects.toThrow("Потсетникот е веќе испратен.");
  });
});

describe("cron: the second send", () => {
  it("emails the guests again with the new date and adds to sent_count", async () => {
    const eventDate = daysFromNow(60);
    const id = await sentEvent({ event_date: eventDate });
    await admin.from("event_guests").insert([
      { event_id: id, full_name: "Да", email: "cronyes@0219.example.mk", rsvp_status: "confirmed", reminder_sent_at: new Date(Date.now() - 3 * 86_400_000).toISOString() },
      { event_id: id, full_name: "Можеби", email: "cronlater@0219.example.mk", rsvp_status: "later", reminder_sent_at: new Date(Date.now() - 3 * 86_400_000).toISOString() },
      { event_id: id, full_name: "Не", email: "cronno@0219.example.mk", rsvp_status: "declined" },
    ]);
    const newDate = daysFromNow(90);
    await moveDate(id, newDate);
    // Held: a cron run sends nothing.
    await runDueReminders(new Date(Date.now() + 120_000), "https://kadesum.mk");
    expect(mail.sent.filter((m) => m.to.startsWith("cron"))).toEqual([]);

    await sendReminderNow(id);
    const results = await runDueReminders(new Date(Date.now() + 120_000), "https://kadesum.mk");
    expect(results.find((r) => r.eventId === id)).toEqual({ eventId: id, sent: 2, failed: 0 });
    expect(mail.sent.filter((m) => m.to.startsWith("cron")).map((m) => m.to).sort()).toEqual(["cronlater@0219.example.mk", "cronyes@0219.example.mk"]);
    expect(await getReminder(id)).toMatchObject({ status: "sent", sentCount: 9, dateChange: null });
  });
});

describe("heads-up to the full-access organizers", () => {
  const SEND_AT = (eventDate: string) => admin.rpc("default_reminder_at", { p_event_date: eventDate }).then((r) => new Date(r.data as string));
  async function headsUpEvent(contact: string | null) {
    const eventDate = daysFromNow(60);
    const id = await newEvent({ event_date: eventDate, contact_email: contact });
    const sendAt = await SEND_AT(eventDate);
    return { id, now: new Date(sendAt.getTime() - 2 * 86_400_000), sendAt };
  }
  async function organizer(eventId: string, email: string | null, access: "full" | "side", i: number) {
    const base: Record<string, unknown> =
      access === "full"
        ? { event_id: eventId, access, side: null, full_name: `Орг ${i}`, email, username: `o0219_${eventId.slice(0, 8)}_${i}`, password_hash: "x" }
        : { event_id: eventId, access, side: "bride", username: `o0219_${eventId.slice(0, 8)}_${i}`, password_hash: "x" };
    const { error } = await admin.from("event_co_organizers").insert(base);
    if (error) throw error;
  }
  const mine = (id: string, to: string[]) => mail.sent.filter((m) => to.includes(m.to));

  it("emails the contact and each full-access organizer once, deduplicated case-insensitively", async () => {
    const { id, now } = await headsUpEvent("Couple@0219.example.mk");
    await organizer(id, "couple@0219.example.mk", "full", 1);
    await organizer(id, "second@0219.example.mk", "full", 2);
    const results = await runReminderHeadsUps(now, "https://kadesum.mk");
    expect(results.find((r) => r.eventId === id)).toEqual({ eventId: id, emailed: true });
    expect(mine(id, ["Couple@0219.example.mk", "couple@0219.example.mk", "second@0219.example.mk"]).map((m) => m.to).sort()).toEqual(["Couple@0219.example.mk", "second@0219.example.mk"]);
  });

  it("skips a full-access organizer without an email, and a side organizer", async () => {
    const { id, now } = await headsUpEvent("only@0219.example.mk");
    await organizer(id, null, "full", 1);
    await organizer(id, null, "side", 2);
    await runReminderHeadsUps(now, "https://kadesum.mk");
    expect(mine(id, ["only@0219.example.mk"])).toHaveLength(1);
  });

  it("keeps the claim when one email fails but another goes out", async () => {
    const { id, now, sendAt } = await headsUpEvent("a@0219.example.mk");
    await organizer(id, "b@0219.example.mk", "full", 1);
    mail.failTo.add("a@0219.example.mk");
    expect((await runReminderHeadsUps(now, "https://kadesum.mk")).find((r) => r.eventId === id)).toEqual({ eventId: id, emailed: true });
    expect(mine(id, ["a@0219.example.mk", "b@0219.example.mk"]).map((m) => m.to)).toEqual(["b@0219.example.mk"]);
    expect((await row(id))!.heads_up_emailed_for).not.toBeNull();
    expect(new Date((await row(id))!.heads_up_emailed_for!).toISOString()).toBe(sendAt.toISOString());
  });

  it("releases the claim when every email fails, and retries the next run", async () => {
    const { id, now } = await headsUpEvent("a@0219.example.mk");
    await organizer(id, "b@0219.example.mk", "full", 1);
    mail.failTo.add("a@0219.example.mk").add("b@0219.example.mk");
    expect((await runReminderHeadsUps(now, "https://kadesum.mk")).find((r) => r.eventId === id)).toEqual({ eventId: id, emailed: false });
    expect((await row(id))!.heads_up_emailed_for).toBeNull();
    mail.failTo.clear();
    expect((await runReminderHeadsUps(now, "https://kadesum.mk")).find((r) => r.eventId === id)).toEqual({ eventId: id, emailed: true });
    expect(mine(id, ["a@0219.example.mk", "b@0219.example.mk"])).toHaveLength(2);
  });

  it("with no recipient at all the event is only stamped", async () => {
    const { id, now } = await headsUpEvent(null);
    await organizer(id, null, "full", 1);
    expect((await runReminderHeadsUps(now, "https://kadesum.mk")).find((r) => r.eventId === id)).toEqual({ eventId: id, emailed: false });
    expect((await row(id))!.heads_up_emailed_for).not.toBeNull();
    // Stamped, so the next run does not try again.
    expect((await runReminderHeadsUps(now, "https://kadesum.mk")).find((r) => r.eventId === id)).toBeUndefined();
  });
});
