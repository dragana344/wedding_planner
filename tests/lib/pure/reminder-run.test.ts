// @vitest-environment node
//
// The daily reminder run with long guest lists: it has to end inside the five
// minutes a function gets, stay under Resend's ten requests a second, and
// leave what did not fit for the next run without reminding anyone twice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "@/tests/helpers/memory-db";
import { fakeResend } from "@/tests/helpers/fake-resend";
import { startVirtualTime, timed } from "@/tests/helpers/virtual-time";

const holder = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => holder.client }));
vi.mock("@/lib/entitlements/server", () => ({ eventHasFeature: async () => true }));

import { runDueReminders } from "@/lib/couple/reminders";

const SITE = "https://kadesi.example";
const RUN_AT = new Date("2027-06-01T09:07:00Z");
const FUNCTION_LIMIT_MS = 300_000;
/** What one run may use of it, as the route gives it. */
const stopAt = () => Date.now() + 240_000;

/** `sizes`: how many guests each due event has. */
function world(sizes: number[]) {
  const eventId = (e: number) => `e${e}`;
  const reminders: Row[] = sizes.map((_, e) => ({ event_id: eventId(e), status: "scheduled", sent_count: 0 }));
  const guests: Row[] = sizes.flatMap((size, e) =>
    Array.from({ length: size }, (_, i) => ({
      id: `e${e}-g${String(i).padStart(4, "0")}`, event_id: eventId(e), full_name: `Гостин ${i}`, email: `e${e}-g${i}@example.mk`, invite_token: `t${e}-${i}`,
      rsvp_status: "confirmed", reminder_sent_at: null, reminder_sent_for: null, reminder_failed_at: null,
    })),
  );
  const db = memoryDb(
    {
      events: sizes.map((_, e) => ({
        id: eventId(e), couple_names: `Двојка ${e}`, event_date: "2027-06-16", event_type: "wedding", contact_email: null, status: "planned", rsvp_deadline: null,
        venues: { name: "Сала", rsvp_deadline_days: 7 }, event_invitations: { public_slug: `slug${e}` },
      })),
      event_menu_templates: [],
      event_reminders: reminders,
      event_guests: guests,
    },
    {
      due_event_reminders: () => reminders.filter((r) => r.status === "scheduled").map((r) => ({ event_id: r.event_id })),
      claim_event_reminder: ({ p_event_id }) => {
        const row = reminders.find((r) => r.event_id === p_event_id && r.status === "scheduled");
        if (row) row.status = "sending";
        return Boolean(row);
      },
    },
  );
  holder.client = db.client;
  return { db, guests, everyone: guests.map((g) => g.email as string).sort(), statuses: () => reminders.map((r) => r.status) };
}

beforeEach(() => {
  vi.stubEnv("LOG_SILENT", "1");
  startVirtualTime(RUN_AT);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("runDueReminders with many guests", () => {
  it("reminds 1120 guests of four events in one run, inside the limits", async () => {
    const { everyone, statuses } = world([280, 280, 280, 280]);
    const resend = fakeResend({ perSecond: 10, takesMs: 300 });

    const { value: results, tookMs } = await timed(() => runDueReminders(RUN_AT, SITE, stopAt()));

    expect(tookMs).toBeLessThan(FUNCTION_LIMIT_MS);
    expect(resend.addresses().sort()).toEqual(everyone);
    expect(results.map((r) => [r.sent, r.failed])).toEqual([[280, 0], [280, 0], [280, 0], [280, 0]]);
    expect(statuses()).toEqual(["sent", "sent", "sent", "sent"]);
  });

  it("stops in time when they do not all fit, and the next run reminds exactly the rest", async () => {
    const { everyone, statuses } = world([700, 700, 700]);
    const resend = fakeResend({ perSecond: 10, takesMs: 300 });

    const { tookMs } = await timed(() => runDueReminders(RUN_AT, SITE, stopAt()));
    expect(tookMs).toBeLessThan(FUNCTION_LIMIT_MS);
    expect(resend.delivered.length).toBeGreaterThan(700);
    expect(resend.delivered.length).toBeLessThan(everyone.length);
    // Half done and never started both wait for the next run.
    expect(statuses()).toEqual(["sent", "scheduled", "scheduled"]);

    vi.setSystemTime(new Date("2027-06-02T09:07:00Z"));
    await timed(() => runDueReminders(new Date("2027-06-02T09:07:00Z"), SITE, stopAt()));
    expect(resend.addresses().sort()).toEqual(everyone);
    expect(statuses()).toEqual(["sent", "sent", "sent"]);
  });
});

describe("runDueReminders when Resend refuses", () => {
  it("waits as long as Resend asks and sends the same email again", async () => {
    const { everyone, guests } = world([20]);
    // Someone else uses up the second: the first ten requests are turned away.
    const resend = fakeResend({ refuse: (request) => (request <= 10 ? { status: 429, name: "rate_limit_exceeded", retryAfter: 2 } : null) });

    const { value: results, tookMs } = await timed(() => runDueReminders(RUN_AT, SITE, stopAt()));

    expect(results).toEqual([{ eventId: "e0", sent: 20, failed: 0 }]);
    expect(resend.addresses().sort()).toEqual(everyone);
    expect(guests.every((g) => g.reminder_failed_at === null)).toBe(true);
    expect(tookMs).toBeGreaterThanOrEqual(4000); // the first group was turned away twice, two seconds each
  });

  it("gives up on one email after a few tries, so a busy hour cannot hold the run", async () => {
    world([5]);
    fakeResend({ refuse: () => ({ status: 429, name: "rate_limit_exceeded", retryAfter: 1 }) });
    const { value: results, tookMs } = await timed(() => runDueReminders(RUN_AT, SITE, stopAt()));
    expect(results).toEqual([{ eventId: "e0", sent: 0, failed: 5 }]);
    expect(tookMs).toBeLessThan(30_000);
  });

  it("stops for the day when the account's emails are used up, and goes on with the rest once there are more", async () => {
    const { everyone, guests, statuses } = world([40, 40]);
    let quota = 12;
    const resend = fakeResend({ refuse: () => (quota-- > 0 ? null : { status: 429, name: "daily_quota_exceeded" }) });

    await timed(() => runDueReminders(RUN_AT, SITE, stopAt()));
    expect(resend.delivered).toHaveLength(12);
    expect(resend.requests()).toBeLessThanOrEqual(15); // the group that hit the limit, and no more after it
    expect(guests.filter((g) => g.reminder_failed_at !== null).length).toBeLessThanOrEqual(3);
    expect(statuses()).toEqual(["scheduled", "scheduled"]);

    quota = Infinity;
    await timed(() => runDueReminders(new Date("2027-06-02T09:07:00Z"), SITE, stopAt()));
    expect(resend.addresses().sort()).toEqual(everyone);
    expect(guests.every((g) => g.reminder_failed_at === null)).toBe(true);
    expect(statuses()).toEqual(["sent", "sent"]);
  });
});

describe("runDueReminders when the database cannot note a sent reminder", () => {
  it("says so in the log, because that guest may be reminded again", async () => {
    vi.stubEnv("LOG_SILENT", "0");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = world([1]);
    fakeResend();
    db.failUpdatesOf.add("event_guests");
    await timed(() => runDueReminders(RUN_AT, SITE, stopAt()));
    expect(errors.mock.calls.map(([line]) => JSON.parse(line as string))).toContainEqual(expect.objectContaining({ msg: "reminder_mark_failed", event_id: "e0", guest_id: "e0-g0000" }));
  });
});
