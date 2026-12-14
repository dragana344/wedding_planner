// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// One event's numbers can be made to fail, to show the run carries on.
const failing = vi.hoisted(() => ({ eventId: null as string | null }));
const logSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/log", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/log")>()), log: logSpy }));
const emails = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  emailConfigured: () => true,
  sendEmail: async ({ to }: { to: string }) => void emails.push(to),
}));
vi.mock("@/lib/couple/menu-submissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/couple/menu-submissions")>();
  return {
    ...actual,
    currentMenuNumbers: (eventId: string) => (eventId === failing.eventId ? Promise.reject(new Error("boom")) : actual.currentMenuNumbers(eventId)),
  };
});

import { runMenuAutoSend } from "@/lib/couple/menu-auto-send";
import { listMenuSubmissions } from "@/lib/couple/menu-submissions";
import { recordCoupleAnswer } from "@/lib/couple/rsvp-answers";
import { listCoupleNotifications } from "@/lib/couple/notifications";
import { AUTO_SEND_HELD_TITLE } from "@/lib/couple/menu-auto-hold";
import { todayIn } from "@/lib/date";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let venueId: string;
let menuA: string;
let menuB: string;

function inDays(n: number): string {
  const d = new Date(`${todayIn()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function newEvent(name: string, daysAway: number, createdDaysAgo = 100, menus = true): Promise<string> {
  const created = new Date(Date.now() - createdDaysAgo * 86_400_000).toISOString();
  const { data, error } = await admin.from("events").insert({ venue_id: venueId, couple_names: name, event_date: inDays(daysAway), created_at: created }).select("id").single();
  if (error) throw error;
  if (menus) {
    const { error: e2 } = await admin.from("event_menu_templates").insert([menuA, menuB].map((m) => ({ event_id: data.id, menu_template_id: m })));
    if (e2) throw e2;
  }
  return data.id;
}

async function guest(eventId: string, name: string, status: string, counts: Record<string, number> = {}, allergies: string | null = null): Promise<string> {
  const { data, error } = await admin.from("event_guests").insert({ event_id: eventId, full_name: name, rsvp_status: status, party_size: 2, allergies }).select("id").single();
  if (error) throw error;
  const rows = Object.entries(counts).map(([menu_template_id, count]) => ({ guest_id: data.id, menu_template_id, count }));
  if (rows.length) {
    const { error: e2 } = await admin.from("event_guest_menu_counts").insert(rows);
    if (e2) throw e2;
  }
  return data.id;
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `AutoSend ${stamp}` }).select("id").single()).data!.id;
  menuA = (await admin.from("menu_templates").insert({ venue_id: venueId, name: "Класично" }).select("id").single()).data!.id;
  menuB = (await admin.from("menu_templates").insert({ venue_id: venueId, name: "Посно" }).select("id").single()).data!.id;
}, 60_000);

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("runMenuAutoSend", () => {
  it("sends once with the confirmed numbers and the unanswered count; a second run does nothing", async () => {
    const e = await newEvent("Автоматски", 10);
    const anaId = await guest(e, "Ана", "confirmed", { [menuA]: 1, [menuB]: 1 }, "без кашкавал");
    await guest(e, "Бојан", "later");
    await guest(e, "Вера", "declined");

    expect((await runMenuAutoSend(new Date())).sent).toContain(e);
    const [sub] = await listMenuSubmissions(e);
    expect(sub).toMatchObject({ sentBy: "Автоматски", source: "auto", unanswered: 1, seenAt: null, allergySummary: null });
    expect(sub.numbers.total).toBe(2);
    expect(sub.numbers.menus).toEqual([
      { id: menuA, name: "Класично", count: 1 },
      { id: menuB, name: "Посно", count: 1 },
    ]);
    // 0182: the unanswered guest (party of 2) goes in as the prefilled estimate, split like the real counts, kept apart.
    expect(sub.estimate).toEqual({
      menus: [
        { id: menuA, name: "Класично", count: 1 },
        { id: menuB, name: "Посно", count: 1 },
      ],
      total: 2,
    });
    // 0184: and how many people it stood for, so later answers shrink it.
    expect(sub.estimatedPeople).toBe(2);
    // Auto-send means the couple never finished, so it's always the raw fallback, never a summary.
    // The venue-visible notes are nameless: text only, no guest name or id, in the read model and in the stored row.
    expect(sub.allergyNotes).toEqual([
      { menuId: menuA, menuName: "Класично", notes: [{ text: "без кашкавал" }] },
      { menuId: menuB, menuName: "Посно", notes: [{ text: "без кашкавал" }] },
    ]);
    const { data: stored } = await admin.from("event_menu_submissions").select("allergy_notes").eq("id", sub.id).single();
    const storedJson = JSON.stringify(stored!.allergy_notes);
    expect(storedJson).not.toContain("Ана");
    expect(storedJson).not.toContain(anaId);
    expect(storedJson).not.toMatch(/guestName|guestId/);
    for (const g of stored!.allergy_notes as { notes: Record<string, unknown>[] }[]) for (const n of g.notes) expect(Object.keys(n)).toEqual(["text"]);

    expect((await runMenuAutoSend(new Date())).sent).not.toContain(e);
    expect(await listMenuSubmissions(e, 5)).toHaveLength(1);
  });

  it("0182: everyone answered — no estimate stored", async () => {
    const e = await newEvent("Сите одговориле", 9);
    await guest(e, "Ана", "confirmed", { [menuA]: 2 });
    expect((await runMenuAutoSend(new Date())).sent).toContain(e);
    const [sub] = await listMenuSubmissions(e);
    expect(sub.estimate).toBeNull();
    expect(sub.unanswered).toBe(0);
    const { data } = await admin.from("event_menu_submissions").select("estimated_total, estimated_counts, allergy_key").eq("id", sub.id).single();
    expect(data).toMatchObject({ estimated_total: 0, estimated_counts: null });
    expect(typeof data!.allergy_key).toBe("string");
  });

  it("the insert itself refuses an event that already has a submission", async () => {
    const e = await newEvent("Гонка", 5);
    const args = { p_event_id: e, p_counts: { [menuA]: 1 }, p_titles: { [menuA]: "Класично" }, p_total: 1, p_unanswered: 0, p_allergy_notes: null };
    expect((await admin.rpc("insert_auto_menu_submission", args)).data).toBe(true);
    expect((await admin.rpc("insert_auto_menu_submission", args)).data).toBe(false);
  });

  it("does nothing for events with no menus, created late, far away, past, already sent or erased", async () => {
    const noMenus = await newEvent("Без мени", 10, 100, false);
    const late = await newEvent("Доцна", 10, 3);
    const far = await newEvent("Далеку", 16);
    const past = await newEvent("Минат", -1);
    const sent = await newEvent("Испратено", 10);
    await admin.from("event_menu_submissions").insert({ event_id: sent, sent_by: "Младенците", counts: {}, menu_titles: {}, total: 0 });
    const erased = await newEvent("Избришан", 10);
    await admin.from("events").update({ personal_data_erased_at: new Date().toISOString() }).eq("id", erased);

    const { sent: ids } = await runMenuAutoSend(new Date());
    for (const e of [noMenus, late, far, past, erased]) {
      expect(ids).not.toContain(e);
      expect(await listMenuSubmissions(e, 5)).toHaveLength(0);
    }
    expect(ids).not.toContain(sent);
    expect(await listMenuSubmissions(sent, 5)).toHaveLength(1);
  });

  it("skips cancelled events", async () => {
    const cancelled = await newEvent("Откажан", 10);
    const { error } = await admin.from("events").update({ status: "cancelled" }).eq("id", cancelled);
    if (error) throw error;
    expect((await runMenuAutoSend(new Date())).sent).not.toContain(cancelled);
    expect(await listMenuSubmissions(cancelled, 5)).toHaveLength(0);
  });

  it("one failing event does not stop the events after it", async () => {
    const bad = await newEvent("Грешка", 3); // earlier date: processed first
    const good = await newEvent("Продолжува", 12);
    failing.eventId = bad;
    logSpy.mockClear();
    try {
      const { sent } = await runMenuAutoSend(new Date());
      expect(sent).not.toContain(bad);
      expect(sent).toContain(good);
      expect(logSpy).toHaveBeenCalledWith("error", "menu_auto_send_failed", expect.objectContaining({ event_id: bad, error_message: "boom" }));
    } finally {
      failing.eventId = null;
    }
  });

  it("sends on the 15th day and on the event day", async () => {
    const fifteen = await newEvent("Петнаесет", 15);
    const today = await newEvent("Денес", 0);
    const { sent } = await runMenuAutoSend(new Date());
    expect(sent).toContain(fifteen);
    expect(sent).toContain(today);
  });
});

// Moved here from tests/lib/couple/menu-choices.test.ts: runMenuAutoSend is
// one global job, so only this file runs it (files run in parallel).
describe("runMenuAutoSend and children without a meal", () => {
  it("the automatic send carries the children without a meal too", async () => {
    const e = await newEvent("Деца без оброк", 10, 100, false);
    const { error } = await admin.from("event_menu_templates").insert({ event_id: e, menu_template_id: menuA });
    if (error) throw error;
    const id = await guest(e, "Ана", "confirmed");
    await recordCoupleAnswer(e, id, { status: "confirmed", partySize: 2, childrenCount: 1, noMealCount: 1 }, "couple");
    const { sent } = await runMenuAutoSend(new Date());
    expect(sent).toContain(e);
    expect((await listMenuSubmissions(e))[0].numbers).toMatchObject({ total: 1, noMeal: 1 });
  });
});

describe("runMenuAutoSend waits for the RSVP deadline", () => {
  // One run for all four events (other test files run the same global job in
  // parallel), checked on each event's own submissions.
  // The deadline is set in the same insert, so no parallel run can see the
  // event due without it.
  async function withDeadline(name: string, daysAway: number, deadlineDaysAway: number): Promise<string> {
    const created = new Date(Date.now() - 100 * 86_400_000).toISOString();
    const { data, error } = await admin
      .from("events")
      .insert({ venue_id: venueId, couple_names: name, event_date: inDays(daysAway), created_at: created, rsvp_deadline: inDays(deadlineDaysAway) })
      .select("id")
      .single();
    if (error) throw error;
    const { error: e2 } = await admin.from("event_menu_templates").insert([menuA, menuB].map((m) => ({ event_id: data.id, menu_template_id: m })));
    if (e2) throw e2;
    await guest(data.id, `${name} гостин`, "confirmed", { [menuA]: 2 });
    return data.id;
  }

  it("holds while guests can still answer, then sends; the event day is the last chance", async () => {
    const open = await withDeadline("Рок за 3 дена", 10, 3);
    const deadlineToday = await withDeadline("Рок денес", 10, 0);
    const deadlinePassed = await withDeadline("Рок вчера", 10, -1);
    const eventDay = await withDeadline("Рок на денот", 0, 0);
    await runMenuAutoSend(new Date());
    expect(await listMenuSubmissions(open)).toEqual([]);
    expect(await listMenuSubmissions(deadlineToday)).toEqual([]);
    expect(await listMenuSubmissions(deadlinePassed)).toHaveLength(1);
    expect(await listMenuSubmissions(eventDay)).toHaveLength(1);
  });
});

describe("runMenuAutoSend and answers still under 'Да се провери'", () => {
  async function waiting(eventId: string, status: "confirmed" | "declined"): Promise<string> {
    const { data, error } = await admin
      .from("event_rsvp_answers")
      .insert({ event_id: eventId, source: "shared", full_name: "Непознат", status, party_size: status === "confirmed" ? 4 : null, match: "review", review_state: "pending" })
      .select("id")
      .single();
    if (error) throw error;
    return data.id;
  }

  it("waits while a waiting 'yes' is unresolved, tells the couple, and sends once it is resolved", async () => {
    const e = await newEvent("Чека проверка", 10);
    await guest(e, "Ана", "confirmed", { [menuA]: 2 });
    const answerId = await waiting(e, "confirmed");

    const first = await runMenuAutoSend(new Date(), "https://example.test");
    expect(first.sent).not.toContain(e);
    expect(first.held).toContain(e);
    expect(await listMenuSubmissions(e, 5)).toHaveLength(0);
    expect((await listCoupleNotifications(e)).map((n) => n.title)).toContain(AUTO_SEND_HELD_TITLE);

    await admin.from("event_rsvp_answers").update({ review_state: "ignored" }).eq("id", answerId);
    expect((await runMenuAutoSend(new Date())).sent).toContain(e);
    expect((await listCoupleNotifications(e)).map((n) => n.title)).not.toContain(AUTO_SEND_HELD_TITLE);
  });

  it("emails once: the real audit row stops the next run from telling again", async () => {
    const e = await newEvent("Еден мејл", 10);
    const { error } = await admin.from("events").update({ contact_email: "par@example.test" }).eq("id", e);
    if (error) throw error;
    await guest(e, "Ана", "confirmed", { [menuA]: 2 });
    await waiting(e, "confirmed");

    emails.length = 0;
    await runMenuAutoSend(new Date(), "https://example.test");
    const told = emails.length;
    expect(told).toBeGreaterThan(0);
    await runMenuAutoSend(new Date(), "https://example.test");
    expect(emails.length).toBe(told);
  });

  it("does not hold for a read-only venue or tell about a cancelled event", async () => {
    const locked = await newEvent("Заклучена сала", 10);
    await guest(locked, "Ана", "confirmed", { [menuA]: 2 });
    await waiting(locked, "confirmed");
    const cancelled = await newEvent("Откажана", 10);
    await waiting(cancelled, "confirmed");
    const { error } = await admin.from("events").update({ status: "cancelled" }).eq("id", cancelled);
    if (error) throw error;
    expect((await listCoupleNotifications(cancelled)).map((n) => n.title)).not.toContain(AUTO_SEND_HELD_TITLE);

    await admin.from("venues").update({ restriction: "read_only", restriction_reason: "тест" }).eq("id", venueId);
    try {
      expect((await listCoupleNotifications(locked)).map((n) => n.title)).not.toContain(AUTO_SEND_HELD_TITLE);
      expect((await runMenuAutoSend(new Date())).sent).toContain(locked);
    } finally {
      await admin.from("venues").update({ restriction: "none", restriction_reason: null }).eq("id", venueId);
    }
  });

  it("tells the couple only after a later RSVP deadline: until then the deadline holds the numbers", async () => {
    const e = await newEvent("Покасен рок", 10);
    await guest(e, "Ана", "confirmed", { [menuA]: 2 });
    await waiting(e, "confirmed");
    const titles = async () => (await listCoupleNotifications(e)).map((n) => n.title);
    const setDeadline = async (daysAway: number) => {
      const { error } = await admin.from("events").update({ rsvp_deadline: inDays(daysAway) }).eq("id", e);
      if (error) throw error;
    };

    for (const daysAway of [3, 0]) {
      await setDeadline(daysAway);
      expect(await titles()).not.toContain(AUTO_SEND_HELD_TITLE);
      // The answer itself is still pointed out.
      expect(await titles()).toContain("Да се провери: 1 одговор");
    }
    await setDeadline(-1);
    expect(await titles()).toContain(AUTO_SEND_HELD_TITLE);
  });

  it("follows the venue's own deadline days when the event has no date of its own", async () => {
    const e = await newEvent("Рок од салата", 10);
    await waiting(e, "confirmed");
    const { error } = await admin.from("venues").update({ rsvp_deadline_days: 5 }).eq("id", venueId);
    if (error) throw error;
    try {
      expect((await listCoupleNotifications(e)).map((n) => n.title)).not.toContain(AUTO_SEND_HELD_TITLE);
    } finally {
      await admin.from("venues").update({ rsvp_deadline_days: 15 }).eq("id", venueId);
    }
    expect((await listCoupleNotifications(e)).map((n) => n.title)).toContain(AUTO_SEND_HELD_TITLE);
  });

  it("does not wait for a 'no': it changes nobody who is coming", async () => {
    const e = await newEvent("Не доаѓа", 10);
    await guest(e, "Ана", "confirmed", { [menuA]: 2 });
    await waiting(e, "declined");
    expect((await runMenuAutoSend(new Date())).sent).toContain(e);
  });
});
