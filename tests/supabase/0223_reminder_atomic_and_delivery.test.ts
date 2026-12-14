// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// 0223: delivery per guest (reminder_failed_at / reminder_sent_for), a new
// reminder when the details change, no "Прати сега" on the event's day, and
// the reminder actions closed against races. Email goes through a fake transport.
const mail = vi.hoisted(() => ({ configured: true, sent: [] as { to: string; subject: string; text: string }[], failTo: new Set<string>() }));
vi.mock("@/lib/email", () => ({
  emailConfigured: () => mail.configured,
  sendEmail: async (email: { to: string; subject: string; text: string }) => {
    if (mail.failTo.has(email.to)) throw new Error("Resend responded 500");
    mail.sent.push(email);
  },
}));

import { confirmReminder, getReminder, getReminderNotice, runDueReminders, sendReminderNow, setReminder } from "@/lib/couple/reminders";
import { reminderFingerprint } from "@/lib/couple/reminder-fingerprint";
import { addDaysToIso, todayIn, VENUE_TIME_ZONE } from "@/lib/date";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const VENUE = "0223 Салата";
let venueId: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: VENUE }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});
beforeEach(() => {
  mail.configured = true;
  mail.sent.length = 0;
  mail.failTo.clear();
});

const HOUR = 3_600_000;
function daysFromNow(days: number): string {
  return addDaysToIso(todayIn(), days);
}
async function newEvent(fields: Record<string, unknown> = {}) {
  const { data, error } = await admin
    .from("events")
    .insert({ venue_id: venueId, couple_names: "Ана и Марко", event_date: daysFromNow(60), event_type: "wedding", created_at: "2020-01-01T00:00:00Z", ...fields })
    .select("id")
    .single();
  if (error) throw error;
  return data!.id as string;
}
const fp = (coupleNames: string, eventDate: string) => reminderFingerprint({ eventType: "wedding", coupleNames, eventDate, venueName: VENUE, menuCount: 0 });
async function addReminder(eventId: string, fields: Record<string, unknown>) {
  const { error } = await admin.from("event_reminders").insert({ event_id: eventId, send_at: new Date(Date.now() - HOUR).toISOString(), ...fields });
  if (error) throw error;
}
async function guest(eventId: string, name: string, fields: Record<string, unknown> = {}) {
  const { data, error } = await admin
    .from("event_guests")
    .insert({ event_id: eventId, full_name: name, email: `${name}@0223.example.mk`, rsvp_status: "confirmed", ...fields })
    .select("id")
    .single();
  if (error) throw error;
  return data!.id as string;
}
async function guestRow(id: string) {
  const { data } = await admin.from("event_guests").select("reminder_sent_at, reminder_sent_for, reminder_failed_at, updated_at").eq("id", id).single();
  return data!;
}
async function reminderRow(eventId: string) {
  const { data } = await admin.from("event_reminders").select("status, send_at, date_change_note, sent_at, sent_count, confirmed_send_at").eq("event_id", eventId).maybeSingle();
  return data;
}
const run = () => runDueReminders(new Date(Date.now() + 120_000), "https://kadesum.mk");
const mine = (...names: string[]) => mail.sent.filter((m) => names.some((n) => m.to === `${n}@0223.example.mk`));

describe("delivery per guest", () => {
  it("stamps a guest with when and what was sent, and clears an earlier failure", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date });
    await addReminder(id, { status: "scheduled" });
    const a = await guest(id, "ok", { reminder_failed_at: "2020-01-01T00:00:00Z" });
    await run();
    expect(await guestRow(a)).toMatchObject({ reminder_failed_at: null, reminder_sent_for: fp("Ана и Марко", date) });
    expect((await guestRow(a)).reminder_sent_at).not.toBeNull();
  });

  it("skips a typed-in guest unless they were sent the invitation", async () => {
    const id = await newEvent();
    await addReminder(id, { status: "scheduled" });
    await guest(id, "typed", { added_manually: true });
    await guest(id, "invited", { added_manually: true, invitation_sent_at: "2026-01-01T00:00:00Z" });
    await guest(id, "digital");
    const r = await run();
    expect(r.find((x) => x.eventId === id)).toEqual({ eventId: id, sent: 2, failed: 0 });
    expect(mine("typed")).toHaveLength(0);
    expect(mine("invited")).toHaveLength(1);
  });

  it("a failed send is marked on the guest, keeps what they had, and the retry reaches them", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date });
    await addReminder(id, { status: "scheduled" });
    const a = await guest(id, "okA");
    const b = await guest(id, "badB");
    mail.failTo.add("badB@0223.example.mk");
    const first = await run();
    expect(first.find((r) => r.eventId === id)).toEqual({ eventId: id, sent: 1, failed: 1 });
    expect((await guestRow(b)).reminder_failed_at).not.toBeNull();
    expect(await guestRow(b)).toMatchObject({ reminder_sent_at: null, reminder_sent_for: null });
    expect((await reminderRow(id))!.status).toBe("scheduled");
    // The failed mark does not move the guest's version stamp (a send is not an edit).
    const before = (await guestRow(a)).updated_at;
    expect((await guestRow(a)).reminder_sent_for).toBe(fp("Ана и Марко", date));

    mail.failTo.clear();
    await run();
    expect(await guestRow(b)).toMatchObject({ reminder_failed_at: null, reminder_sent_for: fp("Ана и Марко", date) });
    expect((await guestRow(a)).updated_at).toBe(before);
    expect((await reminderRow(id))!.status).toBe("sent");
  });

  it("a failure after an earlier send keeps reminder_sent_at/for as they were", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date });
    await addReminder(id, { status: "scheduled" });
    const old = "2020-02-02T10:00:00.000Z";
    const g = await guest(id, "stale", { reminder_sent_at: old, reminder_sent_for: fp("Стари имиња", date) });
    mail.failTo.add("stale@0223.example.mk");
    await run();
    const r = await guestRow(g);
    expect(new Date(r.reminder_sent_at!).toISOString()).toBe(old);
    expect(r.reminder_sent_for).toBe(fp("Стари имиња", date));
    expect(r.reminder_failed_at).not.toBeNull();
  });
});

describe("details changed between attempts", () => {
  it("the retry sends to everyone, even guests who already got the first version, with the new details", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date });
    await addReminder(id, { status: "scheduled" });
    const a = await guest(id, "gotA");
    const b = await guest(id, "badB");
    mail.failTo.add("badB@0223.example.mk");
    await run();
    expect(mine("gotA")).toHaveLength(1);
    expect(mine("gotA")[0].text).toContain("Ана и Марко");

    await admin.from("events").update({ couple_names: "Ана и Игор" }).eq("id", id);
    mail.failTo.clear();
    mail.sent.length = 0;
    const second = await run();
    expect(second.find((r) => r.eventId === id)).toEqual({ eventId: id, sent: 2, failed: 0 });
    expect(mine("gotA", "badB").map((m) => m.to).sort()).toEqual(["badB@0223.example.mk", "gotA@0223.example.mk"]);
    for (const m of mine("gotA", "badB")) expect(m.text).toContain("Ана и Игор");
    expect((await guestRow(a)).reminder_sent_for).toBe(fp("Ана и Игор", date));
    expect((await guestRow(b)).reminder_sent_for).toBe(fp("Ана и Игор", date));
  });

  it("a date moved between the attempts is caught by the fingerprint alone", async () => {
    const id = await newEvent({ event_date: daysFromNow(60) });
    await addReminder(id, { status: "scheduled" });
    await guest(id, "gotA");
    await guest(id, "badB");
    mail.failTo.add("badB@0223.example.mk");
    await run();
    const newDate = daysFromNow(70);
    await admin.from("events").update({ event_date: newDate }).eq("id", id);
    // Whatever the date trigger did to the time, make it due again.
    await admin.from("event_reminders").update({ send_at: new Date(Date.now() - HOUR).toISOString(), status: "scheduled" }).eq("event_id", id);
    mail.failTo.clear();
    mail.sent.length = 0;
    const second = await run();
    expect(second.find((r) => r.eventId === id)).toEqual({ eventId: id, sent: 2, failed: 0 });
    const [d, m, y] = [newDate.slice(8), newDate.slice(5, 7), newDate.slice(0, 4)];
    for (const mm of mine("gotA", "badB")) expect(mm.text).toContain(`${d}.${m}.${y}`);
  });

  it("a guest reminded before the fingerprint existed is not out of date", async () => {
    const id = await newEvent();
    await addReminder(id, { status: "scheduled" });
    await guest(id, "legacy", { reminder_sent_at: "2020-02-02T10:00:00Z" });
    await guest(id, "fresh");
    const r = await run();
    expect(r.find((x) => x.eventId === id)).toEqual({ eventId: id, sent: 1, failed: 0 });
    expect(mine("legacy")).toHaveLength(0);
  });
});

describe("the resend notice for changed details", () => {
  it("appears once sent, with someone holding a different version, and the event ahead", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date });
    await addReminder(id, { status: "sent", sent_at: new Date(Date.now() - 3 * 24 * HOUR).toISOString(), sent_count: 2 });
    await guest(id, "cur", { reminder_sent_at: new Date().toISOString(), reminder_sent_for: fp("Ана и Марко", date) });
    await guest(id, "old", { reminder_sent_at: new Date().toISOString(), reminder_sent_for: fp("Ана и Марко", date) });
    expect(await getReminderNotice(id)).toBeNull();

    await admin.from("events").update({ couple_names: "Ана и Игор" }).eq("id", id);
    const notice = await getReminderNotice(id);
    expect(notice).toMatchObject({ kind: "resend", reason: "details", emailEnabled: true });
  });

  it("finds the one guest with an old version among more than 1000 who have the current one", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date });
    const sentAt = new Date().toISOString();
    await addReminder(id, { status: "sent", sent_at: sentAt, sent_count: 2500 });
    const current = fp("Ана и Марко", date);
    // In the middle, so that neither the first nor the last 1000 rows hold it.
    const rows = Array.from({ length: 2500 }, (_, i) => ({
      event_id: id, full_name: `g${i}`, email: `g${i}@0223.example.mk`, rsvp_status: "confirmed", reminder_sent_at: sentAt, reminder_sent_for: i === 1250 ? "v1-other" : current,
    }));
    const { error } = await admin.from("event_guests").insert(rows);
    if (error) throw error;
    expect(await getReminderNotice(id)).toMatchObject({ kind: "resend", reason: "details" });
    await admin.from("event_guests").update({ reminder_sent_for: current }).eq("event_id", id).eq("full_name", "g1250");
    expect(await getReminderNotice(id)).toBeNull();
  });

  it("ignores guests who would not get the reminder, and those sent before the fingerprint", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date });
    await addReminder(id, { status: "sent", sent_at: new Date().toISOString(), sent_count: 1 });
    await guest(id, "legacy", { reminder_sent_at: new Date().toISOString() });
    await guest(id, "no", { rsvp_status: "declined", reminder_sent_at: new Date().toISOString(), reminder_sent_for: "v1-other" });
    await admin.from("event_guests").update({ email: null }).eq("full_name", "no").eq("event_id", id);
    await guest(id, "noemail", { reminder_sent_at: new Date().toISOString(), reminder_sent_for: "v1-other" }).then((g) =>
      admin.from("event_guests").update({ email: null }).eq("id", g),
    );
    expect(await getReminderNotice(id)).toBeNull();
  });

  it("not on the event's day, and not when nobody was reached", async () => {
    const today = todayIn(VENUE_TIME_ZONE);
    const eventDay = await newEvent({ event_date: today });
    await addReminder(eventDay, { status: "sent", sent_at: new Date().toISOString(), sent_count: 1 });
    await guest(eventDay, "d", { reminder_sent_at: new Date().toISOString(), reminder_sent_for: "v1-other" });
    expect(await getReminderNotice(eventDay)).toBeNull();

    const none = await newEvent();
    await addReminder(none, { status: "sent", sent_at: new Date().toISOString(), sent_count: 0 });
    await guest(none, "n", { reminder_sent_at: new Date().toISOString(), reminder_sent_for: "v1-other" });
    expect(await getReminderNotice(none)).toBeNull();
  });

  it("'Прати сега' schedules it, keeps the stamps, and the cron reaches only the out-of-date guests", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date, couple_names: "Ана и Игор" });
    await addReminder(id, { status: "sent", sent_at: new Date(Date.now() - 3 * 24 * HOUR).toISOString(), sent_count: 3 });
    const sentAt = new Date(Date.now() - 3 * 24 * HOUR).toISOString();
    const stale = await guest(id, "stale", { reminder_sent_at: sentAt, reminder_sent_for: fp("Ана и Марко", date) });
    await guest(id, "current", { reminder_sent_at: sentAt, reminder_sent_for: fp("Ана и Игор", date) });
    await guest(id, "legacy", { reminder_sent_at: sentAt });
    await guest(id, "new");

    const now = new Date();
    const reminder = await sendReminderNow(id, now);
    expect(reminder).toMatchObject({ status: "scheduled", sendAt: now.toISOString(), dateChange: null, confirmed: false, sentCount: 3 });
    expect((await guestRow(stale)).reminder_sent_at).not.toBeNull();

    await run();
    expect(mine("stale", "current", "legacy", "new").map((m) => m.to).sort()).toEqual(["new@0223.example.mk", "stale@0223.example.mk"]);
    expect(await getReminder(id)).toMatchObject({ status: "sent", sentCount: 5 });
  });

  it("refuses 'Прати сега' on a sent reminder whose details are current", async () => {
    const date = daysFromNow(60);
    const id = await newEvent({ event_date: date });
    await addReminder(id, { status: "sent", sent_at: new Date().toISOString(), sent_count: 1 });
    await guest(id, "cur", { reminder_sent_at: new Date().toISOString(), reminder_sent_for: fp("Ана и Марко", date) });
    await expect(sendReminderNow(id)).rejects.toThrow("Нема потсетник што чека на одлука.");
    expect((await reminderRow(id))!.status).toBe("sent");
  });
});

describe("no 'Прати сега' on the event's day", () => {
  it("is refused, and the held reminder is left as it was", async () => {
    const today = todayIn(VENUE_TIME_ZONE);
    const id = await newEvent({ event_date: today });
    await addReminder(id, { status: "cancelled", date_change_note: "too_close" });
    await expect(sendReminderNow(id)).rejects.toThrow("Настанот е веќе денес — потсетник повеќе нема смисла.");
    expect(await reminderRow(id)).toMatchObject({ status: "cancelled", date_change_note: "too_close" });
    expect(await getReminderNotice(id)).toBeNull();
  });

  it("still offered the day before", async () => {
    const id = await newEvent({ event_date: daysFromNow(1) });
    await addReminder(id, { status: "cancelled", date_change_note: "too_close" });
    expect(await getReminderNotice(id)).toMatchObject({ kind: "held" });
    expect(await sendReminderNow(id)).toMatchObject({ status: "scheduled" });
  });
});

describe("races", () => {
  async function heldAfterSend() {
    const id = await newEvent();
    await addReminder(id, { status: "cancelled", date_change_note: "moved_after_sent", sent_at: new Date(Date.now() - 24 * HOUR).toISOString(), sent_count: 2 });
    const g = await guest(id, "race", { reminder_sent_at: new Date(Date.now() - 24 * HOUR).toISOString(), reminder_sent_for: "v1-x" });
    return { id, g };
  }

  it("two simultaneous 'Прати сега' (the function): exactly one wins", async () => {
    const { id } = await heldAfterSend();
    const now = new Date().toISOString();
    const results = await Promise.all([1, 2, 3].map(() => admin.rpc("reminder_send_now", { p_event_id: id, p_now: now })));
    expect(results.map((r) => r.error)).toEqual([null, null, null]);
    expect(results.filter((r) => r.data === true)).toHaveLength(1);
  });

  it("two simultaneous 'Прати сега' (the app): one succeeds, the other is refused", async () => {
    const { id } = await heldAfterSend();
    const settled = await Promise.allSettled([sendReminderNow(id), sendReminderNow(id)]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    const lost = settled.find((s) => s.status === "rejected") as PromiseRejectedResult;
    expect(String(lost.reason)).toContain("Нема потсетник што чека на одлука.");
  });

  it("a second press after the first does not clear stamps set meanwhile", async () => {
    const { id, g } = await heldAfterSend();
    expect(await sendReminderNow(id)).toMatchObject({ status: "scheduled" });
    expect((await guestRow(g)).reminder_sent_at).toBeNull();
    await admin.from("event_guests").update({ reminder_sent_at: new Date().toISOString() }).eq("id", g);
    await expect(sendReminderNow(id)).rejects.toThrow("Нема потсетник што чека на одлука.");
    expect((await guestRow(g)).reminder_sent_at).not.toBeNull();
  });

  it("reminder_save never brings 'sending' or 'sent' back to 'scheduled', in either direction", async () => {
    const future = new Date(Date.now() + 5 * 24 * HOUR).toISOString();
    for (const status of ["sending", "sent"] as const) {
      const id = await newEvent();
      await addReminder(id, { status, sent_at: status === "sent" ? new Date().toISOString() : null, sent_count: status === "sent" ? 4 : 0 });
      const g = await guest(id, "s", { reminder_sent_at: new Date().toISOString() });
      const before = await reminderRow(id);
      for (const enabled of [true, false]) {
        const r = await admin.rpc("reminder_save", { p_event_id: id, p_send_at: future, p_enabled: enabled, p_confirmed_send_at: null, p_now: new Date().toISOString() });
        expect(r).toMatchObject({ data: false, error: null });
      }
      expect(await reminderRow(id)).toEqual(before);
      expect((await guestRow(g)).reminder_sent_at).not.toBeNull();
      await expect(setReminder(id, { sendAt: future, enabled: true })).rejects.toThrow("Потсетникот е веќе испратен.");
      await expect(setReminder(id, { sendAt: future, enabled: false })).rejects.toThrow("Потсетникот е веќе испратен.");
    }
  });

  it("reminder_save: creates the row when there is none, and switching on after a send clears the stamps once", async () => {
    const future = new Date(Date.now() + 5 * 24 * HOUR).toISOString();
    const fresh = await newEvent();
    expect((await admin.rpc("reminder_save", { p_event_id: fresh, p_send_at: future, p_enabled: false, p_confirmed_send_at: null, p_now: new Date().toISOString() })).data).toBe(true);
    expect(await reminderRow(fresh)).toMatchObject({ status: "cancelled" });

    const { id, g } = await (async () => {
      const id = await newEvent();
      await addReminder(id, { status: "cancelled", date_change_note: "moved_after_sent", sent_at: new Date(Date.now() - 24 * HOUR).toISOString(), sent_count: 2 });
      return { id, g: await guest(id, "sv", { reminder_sent_at: new Date().toISOString(), reminder_sent_for: "v1-x" }) };
    })();
    // Switching it off keeps the stamps; choosing a time clears them.
    await setReminder(id, { sendAt: future, enabled: false });
    expect((await guestRow(g)).reminder_sent_at).not.toBeNull();
    await setReminder(id, { sendAt: future, enabled: true });
    expect(await guestRow(g)).toMatchObject({ reminder_sent_at: null, reminder_sent_for: null });
    expect(await reminderRow(id)).toMatchObject({ status: "scheduled", date_change_note: null });
  });

  it("reminder_confirm only inside the window and only for a scheduled reminder", async () => {
    const id = await newEvent();
    const sendAt = new Date(Date.now() + 2 * 24 * HOUR);
    await addReminder(id, { status: "scheduled", send_at: sendAt.toISOString() });
    expect((await confirmReminder(id)).confirmed).toBe(true);
    expect((await reminderRow(id))!.confirmed_send_at).not.toBeNull();

    const far = await newEvent();
    await addReminder(far, { status: "scheduled", send_at: new Date(Date.now() + 10 * 24 * HOUR).toISOString() });
    const r = await admin.rpc("reminder_confirm", { p_event_id: far, p_now: new Date().toISOString() });
    expect(r).toMatchObject({ data: false, error: null });
    expect((await reminderRow(far))!.confirmed_send_at).toBeNull();

    const sent = await newEvent();
    await addReminder(sent, { status: "sent", send_at: new Date(Date.now() + 2 * 24 * HOUR).toISOString(), sent_at: new Date().toISOString(), sent_count: 1 });
    expect((await admin.rpc("reminder_confirm", { p_event_id: sent, p_now: new Date().toISOString() })).data).toBe(false);
    expect((await reminderRow(sent))!.status).toBe("sent");
    await expect(confirmReminder(sent)).rejects.toThrow("Потсетникот е веќе испратен.");
  });

  it("the functions are callable by the service role only", async () => {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const id = await newEvent();
    const calls = [
      anon.rpc("reminder_save", { p_event_id: id, p_send_at: new Date().toISOString(), p_enabled: true, p_confirmed_send_at: null, p_now: new Date().toISOString() }),
      anon.rpc("reminder_send_now", { p_event_id: id, p_now: new Date().toISOString() }),
      anon.rpc("reminder_confirm", { p_event_id: id, p_now: new Date().toISOString() }),
    ];
    for (const r of await Promise.all(calls)) expect(r.error).not.toBeNull();
  });
});
