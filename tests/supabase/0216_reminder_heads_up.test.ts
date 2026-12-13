// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// 0216: the couple's heads-up 2-3 days before the guests' reminder goes out.
// Email goes through a fake transport (vi.mock of @/lib/email), never Resend.
const mail = vi.hoisted(() => ({ configured: true, sent: [] as { to: string; subject: string; text: string }[], failNext: 0 }));
vi.mock("@/lib/email", () => ({
  emailConfigured: () => mail.configured,
  sendEmail: async (email: { to: string; subject: string; text: string }) => {
    if (mail.failNext > 0) {
      mail.failNext--;
      throw new Error("Resend responded 500");
    }
    mail.sent.push(email);
  },
}));

import { confirmReminder, getReminder, getReminderNotice, setReminder } from "@/lib/couple/reminders";
import { headsUpMessage, runReminderHeadsUps } from "@/lib/couple/reminder-heads-up";
import { addDaysToIso, todayIn } from "@/lib/date";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let venueId: string;
let noFeatureVenueId: string;
let noFeaturePlanId: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "0216 Venue" }).select("id").single()).data!.id;
  noFeaturePlanId = (await admin.from("plans").insert({ name: `0216 ${Date.now()}` }).select("id").single()).data!.id;
  await admin.from("plan_features").insert([{ plan_id: noFeaturePlanId, feature_key: "max_active_events", enabled: true }]);
  noFeatureVenueId = (await admin.from("venues").insert({ name: "0216 No reminders", plan_id: noFeaturePlanId }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().in("id", [venueId, noFeatureVenueId]);
  await admin.from("plans").delete().eq("id", noFeaturePlanId);
});
beforeEach(() => {
  mail.configured = true;
  mail.sent.length = 0;
  mail.failNext = 0;
});

async function newEvent(fields: Record<string, unknown> = {}, venue = venueId) {
  const { data, error } = await admin
    .from("events")
    .insert({ venue_id: venue, couple_names: "Ана и Марко", event_date: "2099-07-20", created_at: "2020-01-01T00:00:00Z", ...fields })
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
    .select("send_at, status, date_change_note, confirmed_send_at, heads_up_emailed_for")
    .eq("event_id", eventId)
    .maybeSingle();
  return data
    ? {
        ...data,
        send_at: new Date(data.send_at).toISOString(),
        confirmed_send_at: data.confirmed_send_at ? new Date(data.confirmed_send_at).toISOString() : null,
        heads_up_emailed_for: data.heads_up_emailed_for ? new Date(data.heads_up_emailed_for).toISOString() : null,
      }
    : null;
}
async function due(now: string) {
  const { data, error } = await admin.rpc("reminder_heads_up_due", { p_now: now });
  if (error) throw error;
  return (data as { event_id: string; send_at: string }[]).map((d) => d.event_id);
}
async function claim(eventId: string, sendAt: string) {
  const { data, error } = await admin.rpc("claim_reminder_heads_up", { p_event_id: eventId, p_send_at: sendAt });
  if (error) throw error;
  return data as boolean;
}
function daysFromNow(days: number): string {
  return addDaysToIso(todayIn(), days);
}

// Event 2099-07-20: default send time 2099-07-05 10:00 Skopje (CEST) = 08:00Z; heads-up window opens 2099-07-02 08:00Z.
const DEFAULT_SEND = "2099-07-05T08:00:00.000Z";
const IN_WINDOW = "2099-07-03T09:00:00Z";

describe("0216 trigger: a date change that makes the default time already due", () => {
  it("holds the reminder (cancelled, too_close) instead of letting the cron send it at once", async () => {
    const id = await newEvent({ event_date: daysFromNow(60) });
    const close = daysFromNow(10);
    await moveDate(id, close);
    const { data: def } = await admin.rpc("default_reminder_at", { p_event_date: close });
    expect(await row(id)).toMatchObject({ send_at: new Date(def as string).toISOString(), status: "cancelled", date_change_note: "too_close" });
    const { data: dueNow } = await admin.rpc("due_event_reminders", { p_now: new Date().toISOString() });
    expect((dueNow as { event_id: string }[]).map((d) => d.event_id)).not.toContain(id);
    expect(await getReminder(id)).toMatchObject({ status: "cancelled", dateChange: "too_close" });
  });

  it("does nothing while the default time is still ahead", async () => {
    const id = await newEvent({ event_date: daysFromNow(60) });
    await moveDate(id, daysFromNow(90));
    expect(await row(id)).toBeNull();
  });

  it("does nothing when the default time was already past at booking (never sent anyway)", async () => {
    const id = await newEvent({ event_date: daysFromNow(60), created_at: new Date().toISOString() });
    await moveDate(id, daysFromNow(10));
    expect(await row(id)).toBeNull();
  });

  it("does nothing for a cancelled event", async () => {
    const id = await newEvent({ event_date: daysFromNow(60), status: "cancelled" });
    await moveDate(id, daysFromNow(10));
    expect(await row(id)).toBeNull();
  });

  it("the couple resolves the hold by choosing a time, or leaves it off", async () => {
    const id = await newEvent({ event_date: daysFromNow(60) });
    await moveDate(id, daysFromNow(10));
    const sendAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect(await setReminder(id, { sendAt, enabled: true })).toMatchObject({ sendAt, status: "scheduled", dateChange: null });
    const id2 = await newEvent({ event_date: daysFromNow(60) });
    await moveDate(id2, daysFromNow(10));
    expect(await setReminder(id2, { sendAt, enabled: false })).toMatchObject({ status: "cancelled", dateChange: null });
  });
});

describe("0216 reminder_heads_up_due", () => {
  it("is due from three days before the send time until it, and not outside", async () => {
    const id = await newEvent();
    expect(await due("2099-07-02T07:59:00Z")).not.toContain(id);
    expect(await due("2099-07-02T08:00:00Z")).toContain(id);
    expect(await due("2099-07-05T07:59:00Z")).toContain(id);
    expect(await due("2099-07-05T08:00:00Z")).not.toContain(id);
  });

  it("follows the couple's own time", async () => {
    const id = await newEvent();
    await admin.from("event_reminders").insert({ event_id: id, send_at: "2099-07-10T16:00:00Z" });
    expect(await due("2099-07-05T08:00:00Z")).not.toContain(id);
    expect(await due("2099-07-07T16:00:00Z")).toContain(id);
  });

  it("skips confirmed, already-emailed, switched-off, sending, sent, erased and cancelled-event reminders", async () => {
    const confirmed = await newEvent();
    await admin.from("event_reminders").insert({ event_id: confirmed, send_at: DEFAULT_SEND, confirmed_send_at: DEFAULT_SEND });
    const notified = await newEvent();
    await admin.from("event_reminders").insert({ event_id: notified, send_at: DEFAULT_SEND, heads_up_emailed_for: DEFAULT_SEND });
    const off = await newEvent();
    await admin.from("event_reminders").insert({ event_id: off, send_at: DEFAULT_SEND, status: "cancelled" });
    const sending = await newEvent();
    await admin.from("event_reminders").insert({ event_id: sending, send_at: DEFAULT_SEND, status: "sending" });
    const sent = await newEvent();
    await admin.from("event_reminders").insert({ event_id: sent, send_at: DEFAULT_SEND, status: "sent" });
    const erased = await newEvent({ personal_data_erased_at: "2027-02-01T00:00:00Z" });
    const cancelled = await newEvent({ status: "cancelled" });
    const ok = await newEvent();
    const ids = await due(IN_WINDOW);
    for (const id of [confirmed, notified, off, sending, sent, erased, cancelled]) expect(ids).not.toContain(id);
    expect(ids).toContain(ok);
  });

  it("a confirmation or earlier email for another send time does not count", async () => {
    const id = await newEvent();
    await admin.from("event_reminders").insert({
      event_id: id,
      send_at: DEFAULT_SEND,
      confirmed_send_at: "2099-07-04T08:00:00Z",
      heads_up_emailed_for: "2099-07-04T08:00:00Z",
    });
    expect(await due(IN_WINDOW)).toContain(id);
  });

  it("with no row, the default counts only if it was still ahead when the event was booked", async () => {
    const late = await newEvent({ created_at: "2099-07-06T00:00:00Z" });
    expect(await due(IN_WINDOW)).not.toContain(late);
    await admin.from("event_reminders").insert({ event_id: late, send_at: DEFAULT_SEND });
    expect(await due(IN_WINDOW)).toContain(late);
  });

  it("is not callable by anon", async () => {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false },
    });
    expect((await anon.rpc("reminder_heads_up_due", { p_now: IN_WINDOW })).error).not.toBeNull();
    expect((await anon.rpc("claim_reminder_heads_up", { p_event_id: "00000000-0000-0000-0000-000000000000", p_send_at: IN_WINDOW })).error).not.toBeNull();
  });
});

describe("0216 claim_reminder_heads_up", () => {
  it("with no row: creates it on the default time and is true once", async () => {
    const id = await newEvent();
    expect(await claim(id, DEFAULT_SEND)).toBe(true);
    expect(await row(id)).toMatchObject({ send_at: DEFAULT_SEND, status: "scheduled", heads_up_emailed_for: DEFAULT_SEND });
    expect(await claim(id, DEFAULT_SEND)).toBe(false);
    expect(await due(IN_WINDOW)).not.toContain(id);
  });

  it("with no row and a time that is not the default: false, nothing created", async () => {
    const id = await newEvent();
    expect(await claim(id, "2099-07-06T08:00:00.000Z")).toBe(false);
    expect(await row(id)).toBeNull();
  });

  it("with a row: only for its own send time, once, and only while scheduled", async () => {
    const id = await newEvent();
    await admin.from("event_reminders").insert({ event_id: id, send_at: "2099-07-10T16:00:00Z" });
    expect(await claim(id, DEFAULT_SEND)).toBe(false);
    expect(await claim(id, "2099-07-10T16:00:00.000Z")).toBe(true);
    expect(await claim(id, "2099-07-10T16:00:00.000Z")).toBe(false);
    // A new send time gets its own heads-up.
    await admin.from("event_reminders").update({ send_at: "2099-07-11T16:00:00Z" }).eq("event_id", id);
    expect(await claim(id, "2099-07-11T16:00:00.000Z")).toBe(true);

    const off = await newEvent();
    await admin.from("event_reminders").insert({ event_id: off, send_at: DEFAULT_SEND, status: "cancelled" });
    expect(await claim(off, DEFAULT_SEND)).toBe(false);
  });

  it("two callers at once: exactly one wins", async () => {
    const id = await newEvent();
    const results = await Promise.all([claim(id, DEFAULT_SEND), claim(id, DEFAULT_SEND), claim(id, DEFAULT_SEND)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe("0216 confirmReminder and setReminder", () => {
  it("confirms the current time inside the window, creating the row on the default when there is none", async () => {
    const id = await newEvent();
    expect((await getReminder(id)).confirmed).toBe(false);
    const done = await confirmReminder(id, new Date(IN_WINDOW));
    expect(done).toMatchObject({ sendAt: DEFAULT_SEND, status: "scheduled", confirmed: true });
    expect(await row(id)).toMatchObject({ send_at: DEFAULT_SEND, status: "scheduled", confirmed_send_at: DEFAULT_SEND });
    expect(await due(IN_WINDOW)).not.toContain(id);
  });

  it("changes nothing outside the window, or when switched off", async () => {
    const early = await newEvent();
    expect(await confirmReminder(early, new Date("2099-06-01T00:00:00Z"))).toMatchObject({ confirmed: false });
    expect(await row(early)).toBeNull();
    const late = await newEvent();
    expect(await confirmReminder(late, new Date("2099-07-05T08:00:00Z"))).toMatchObject({ confirmed: false });
    expect(await row(late)).toBeNull();
    const off = await newEvent();
    await admin.from("event_reminders").insert({ event_id: off, send_at: DEFAULT_SEND, status: "cancelled" });
    expect(await confirmReminder(off, new Date(IN_WINDOW))).toMatchObject({ status: "cancelled", confirmed: false });
  });

  it("refuses once the reminder is sent or being sent", async () => {
    for (const status of ["sent", "sending"]) {
      const id = await newEvent();
      await admin.from("event_reminders").insert({ event_id: id, send_at: DEFAULT_SEND, status });
      await expect(confirmReminder(id, new Date(IN_WINDOW))).rejects.toThrow("Потсетникот е веќе испратен.");
    }
  });

  it("a time saved inside the window is confirmed; one saved earlier is not; switching off clears it", async () => {
    const now = new Date("2099-07-01T10:00:00Z");
    const id = await newEvent();
    const near = "2099-07-03T12:00:00.000Z";
    expect(await setReminder(id, { sendAt: near, enabled: true }, now)).toMatchObject({ sendAt: near, confirmed: true });
    const far = "2099-07-10T12:00:00.000Z";
    expect(await setReminder(id, { sendAt: far, enabled: true }, now)).toMatchObject({ sendAt: far, confirmed: false });
    expect(await setReminder(id, { sendAt: near, enabled: true }, now)).toMatchObject({ confirmed: true });
    const off = await setReminder(id, { sendAt: near, enabled: false }, now);
    expect(off).toMatchObject({ status: "cancelled", confirmed: false });
    expect((await row(id))!.confirmed_send_at).toBeNull();
  });

  it("the confirmation falls away when the event's date moves the send time", async () => {
    const id = await newEvent();
    await confirmReminder(id, new Date(IN_WINDOW));
    expect((await getReminder(id)).confirmed).toBe(true);
    await moveDate(id, "2099-07-27");
    expect(await getReminder(id)).toMatchObject({ sendAt: "2099-07-12T08:00:00.000Z", confirmed: false });
  });
});

describe("0216 getReminderNotice", () => {
  it("heads_up inside the window, with the email flag; null once confirmed or outside", async () => {
    const id = await newEvent();
    expect(await getReminderNotice(id, new Date("2099-06-01T00:00:00Z"))).toBeNull();
    expect(await getReminderNotice(id, new Date(IN_WINDOW))).toEqual({ kind: "heads_up", sendAt: DEFAULT_SEND, emailEnabled: true });
    mail.configured = false;
    expect(await getReminderNotice(id, new Date(IN_WINDOW))).toMatchObject({ emailEnabled: false });
    await confirmReminder(id, new Date(IN_WINDOW));
    expect(await getReminderNotice(id, new Date(IN_WINDOW))).toBeNull();
  });

  it("held after the date moved too close", async () => {
    const id = await newEvent({ event_date: daysFromNow(60) });
    await moveDate(id, daysFromNow(10));
    expect(await getReminderNotice(id)).toMatchObject({ kind: "held" });
  });

  it("null when the package has no reminders, the event is cancelled, or the default was never going to be sent", async () => {
    const noFeature = await newEvent({}, noFeatureVenueId);
    expect(await getReminderNotice(noFeature, new Date(IN_WINDOW))).toBeNull();
    const cancelled = await newEvent({ status: "cancelled" });
    expect(await getReminderNotice(cancelled, new Date(IN_WINDOW))).toBeNull();
    const late = await newEvent({ created_at: "2099-07-06T00:00:00Z" });
    expect(await getReminderNotice(late, new Date(IN_WINDOW))).toBeNull();
  });
});

describe("0216 runReminderHeadsUps", () => {
  const origin = "https://kadesum.mk";
  async function emailEvent(fields: Record<string, unknown> = {}, contact: string | null = "couple@example.mk") {
    return newEvent({ contact_email: contact, ...fields });
  }

  it("emails the couple once per send time, with the link", async () => {
    const id = await emailEvent();
    const first = await runReminderHeadsUps(new Date(IN_WINDOW), origin);
    expect(first).toContainEqual({ eventId: id, emailed: true });
    const mine = mail.sent.filter((m) => m.to === "couple@example.mk");
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect(mine[0].text).toContain("05.07.2099 во 10:00 (Скопје време)");
    expect(mine[0].text).toContain(`${origin}/couple/guests#reminder`);
    expect(await row(id)).toMatchObject({ heads_up_emailed_for: DEFAULT_SEND });

    const second = await runReminderHeadsUps(new Date("2099-07-04T09:00:00Z"), origin);
    expect(second.map((r) => r.eventId)).not.toContain(id);
  });

  it("a new send time gets a new email", async () => {
    const id = await emailEvent();
    await runReminderHeadsUps(new Date(IN_WINDOW), origin);
    await admin.from("event_reminders").update({ send_at: "2099-07-06T08:00:00Z" }).eq("event_id", id);
    const again = await runReminderHeadsUps(new Date("2099-07-04T09:00:00Z"), origin);
    expect(again).toContainEqual({ eventId: id, emailed: true });
  });

  it("a failed email releases the claim so the next run retries", async () => {
    const id = await emailEvent({}, "retry@example.mk");
    // Other events in the shared database may be due too; fail every send once.
    mail.failNext = 1000;
    const failed = await runReminderHeadsUps(new Date(IN_WINDOW), origin);
    expect(failed).toContainEqual({ eventId: id, emailed: false });
    expect((await row(id))!.heads_up_emailed_for).toBeNull();
    mail.failNext = 0;
    const retried = await runReminderHeadsUps(new Date("2099-07-03T10:00:00Z"), origin);
    expect(retried).toContainEqual({ eventId: id, emailed: true });
    expect(mail.sent.filter((m) => m.to === "retry@example.mk")).toHaveLength(1);
  });

  it("without a contact email nothing is sent, but the event is stamped", async () => {
    const id = await emailEvent({}, null);
    const res = await runReminderHeadsUps(new Date(IN_WINDOW), origin);
    expect(res).toContainEqual({ eventId: id, emailed: false });
    expect((await row(id))!.heads_up_emailed_for).toBe(DEFAULT_SEND);
  });

  it("a confirmed reminder, or a package without reminders, is not emailed", async () => {
    const confirmed = await emailEvent({}, "confirmed@example.mk");
    await confirmReminder(confirmed, new Date(IN_WINDOW));
    const noFeature = await newEvent({ contact_email: "nofeature@example.mk" }, noFeatureVenueId);
    await runReminderHeadsUps(new Date(IN_WINDOW), origin);
    expect(mail.sent.filter((m) => ["confirmed@example.mk", "nofeature@example.mk"].includes(m.to))).toHaveLength(0);
    expect(await row(noFeature)).toBeNull();
  });

  it("does nothing without email configured, and stamps nothing", async () => {
    const id = await emailEvent({}, "off@example.mk");
    mail.configured = false;
    expect(await runReminderHeadsUps(new Date(IN_WINDOW), origin)).toEqual([]);
    expect(await row(id)).toBeNull();
    expect(mail.sent).toHaveLength(0);
  });

  it("the message names the time in Skopje time and offers the link", () => {
    const m = headsUpMessage({ coupleNames: "Ана и Марко", sendAt: "2099-07-05T08:00:00.000Z", link: "https://x.mk/couple/guests#reminder" });
    expect(m.subject).toContain("Ана и Марко");
    expect(m.text).toContain("Потсетникот до гостите се праќа на 05.07.2099 во 10:00 (Скопје време)");
    expect(m.text).toContain("„да“ или „можеби“");
    expect(m.text).toContain("https://x.mk/couple/guests#reminder");
  });
});
