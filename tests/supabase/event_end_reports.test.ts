import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";

// Group C task C3 (0187): past events stay workable for the venue (decision
// 4), "Завршен" is set automatically, and the reports count the venue's own
// money, final guest numbers and deleted events (decision 5).

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const PASSWORD = "staff-password-123";
const EMAIL = `event-end-${stamp}@test.local`;

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => session.client }));

import { assertEventNotEnded, PastEventError } from "@/lib/venue/events";
import { getReport } from "@/lib/venue/reports";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";
import { PATCH as statusRoute } from "@/app/api/venue/events/[eventId]/status/route";
import { PATCH as financeRoute } from "@/app/api/venue/events/[eventId]/finance/route";
import { PATCH as eventRoute } from "@/app/api/venue/events/[eventId]/route";
import { PUT as tablesRoute } from "@/app/api/venue/reservations/[reservationId]/tables/route";

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw error;
  return data as NonNullable<T>;
}

let db: Client;
let venueId: string;
let bigRoom: string;
let smallRoom: string;
let userId: string;
let managerToken: string;

async function newEvent(fields: Record<string, unknown>, rooms: string[] = [bigRoom]): Promise<string> {
  const row = await must(
    admin
      .from("events")
      .insert({ venue_id: venueId, couple_names: `Пар ${stamp}`, event_type: "wedding", status: "confirmed", ...fields })
      .select("id")
      .single(),
  );
  for (const room_id of rooms) await must(admin.from("event_rooms").insert({ event_id: row.id, room_id }));
  return row.id as string;
}

const statusOf = async (id: string) => (await must(admin.from("events").select("status").eq("id", id).single())).status as string;
const complete = (now: string) => must(admin.rpc("complete_ended_events", { p_now: now, p_venue_id: venueId }));

function req(method: string, body: unknown) {
  return new NextRequest("http://localhost/api/venue/events/x", {
    method,
    headers: { "content-type": "application/json", [MANAGER_TOKEN_HEADER]: managerToken },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await db.connect();
  venueId = (await must(admin.from("venues").insert({ name: `Event End ${stamp}` }).select("id").single())).id;
  bigRoom = (await must(admin.from("rooms").insert({ venue_id: venueId, name: "Голема" }).select("id").single())).id;
  smallRoom = (await must(admin.from("rooms").insert({ venue_id: venueId, name: "Мала" }).select("id").single())).id;
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  await must(admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId }));
  const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Менаџер", p_password: "manager-pass-123", p_is_owner: false })).data as string;
  managerToken = (await createManagerElevation(venueId, managerId, "Менаџер", false)).token;
  const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  session.client = c;
});

afterAll(async () => {
  if (userId) await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().eq("id", venueId);
  await db.end();
});

describe("the event's end (decision 4)", () => {
  it("a party ending 03:00 the next day is still open for planning at 01:00, closed after 03:00", async () => {
    const id = await newEvent({ event_date: "2031-01-10", start_time: "20:00", end_time: "03:00" });
    // 00:00 UTC = 01:00 in Skopje (winter).
    await expect(assertEventNotEnded(id, venueId, admin, new Date("2031-01-11T00:00:00Z"))).resolves.toBeUndefined();
    await expect(assertEventNotEnded(id, venueId, admin, new Date("2031-01-11T02:30:00Z"))).rejects.toThrow(PastEventError);
  });

  it("after the end the full edit is refused, but status and money stay editable through their routes", async () => {
    const id = await newEvent({ event_date: "2001-03-03", start_time: "18:00", end_time: "23:00", total_price: 1000, deposit_paid: 200 });
    const full = await eventRoute(
      req("PATCH", {
        couple_names: "Друго име", event_date: "2001-03-03", start_time: "18:00", end_time: "23:00", status: "confirmed", event_type: "wedding",
        guest_count_estimate: null, room_ids: [bigRoom], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: null,
      }),
      { params: Promise.resolve({ eventId: id }) },
    );
    expect(full.status).toBe(409);
    expect((await full.json()).error).toMatch(/Настанот заврши/);

    const status = await statusRoute(req("PATCH", { status: "completed" }), { params: Promise.resolve({ eventId: id }) });
    expect(status.status).toBe(200);
    const finance = await financeRoute(req("PATCH", { total_price: 1000, deposit_paid: 200, amount_paid: 1000 }), { params: Promise.resolve({ eventId: id }) });
    expect(finance.status).toBe(200);
    const below = await financeRoute(req("PATCH", { total_price: 1000, deposit_paid: 200, amount_paid: 100 }), { params: Promise.resolve({ eventId: id }) });
    expect(below.status).toBe(400);

    expect(await must(admin.from("events").select("couple_names, status, amount_paid").eq("id", id).single())).toEqual({
      couple_names: `Пар ${stamp}`, status: "completed", amount_paid: 1000,
    });
  });
});

describe("a date typed wrong, already in the past (T1.3)", () => {
  const move = (id: string, event_date: string) =>
    eventRoute(
      req("PATCH", {
        couple_names: `Пар ${stamp}`, event_date, start_time: "18:00", end_time: "23:00", status: "confirmed", event_type: "wedding",
        guest_count_estimate: null, room_ids: [bigRoom], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: null,
      }),
      { params: Promise.resolve({ eventId: id }) },
    );
  const past = { event_date: "2002-04-04", start_time: "18:00", end_time: "23:00" };
  const dateOf = async (id: string) => (await must(admin.from("events").select("event_date").eq("id", id).single())).event_date;

  it("can be moved forward while the event is new and empty, but not to another past day", async () => {
    const id = await newEvent(past);
    expect((await move(id, "2003-04-04")).status).toBe(409);
    expect((await move(id, "2032-04-04")).status).toBe(200);
    expect(await dateOf(id)).toBe("2032-04-04");
  });

  it("stays closed after a day, with money taken, or with a guest's answer", async () => {
    const old = await newEvent({ ...past, created_at: new Date(Date.now() - 25 * 3600_000).toISOString() });
    const paid = await newEvent({ ...past, event_date: "2002-04-05", total_price: 1000, deposit_paid: 100 });
    const answered = await newEvent({ ...past, event_date: "2002-04-06" });
    await must(admin.from("event_guests").insert({ event_id: answered, full_name: "Гостин", rsvp_status: "confirmed" }));
    for (const id of [old, paid, answered]) expect((await move(id, "2032-05-05")).status).toBe(409);
  });
});

describe("a mini event's tables after its end (T1.3)", () => {
  it("can't be changed any more", async () => {
    const id = await newEvent({ event_date: "2002-06-06", start_time: "18:00", end_time: "21:00", seating_mode: "mini" });
    const reservation = await must(
      admin
        .from("reservations")
        .insert({ venue_id: venueId, room_id: bigRoom, event_id: id, guest_name: "Мини", phone: "070", date: "2002-06-06", start_time: "18:00", end_time: "21:00", party_size: 4, status: "reserved" })
        .select("id")
        .single(),
    );
    const res = await tablesRoute(req("PUT", { table_ids: ["00000000-0000-4000-8000-000000000001"] }), { params: Promise.resolve({ reservationId: reservation.id }) });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Настанот заврши/);
  });
});

describe("automatic Завршен (complete_ended_events)", () => {
  it("completes only the events that have ended, skips cancelled, audits as system", async () => {
    const party = await newEvent({ event_date: "2002-01-10", start_time: "20:00", end_time: "03:00" });
    const noEnd = await newEvent({ event_date: "2002-01-10", start_time: "12:00", end_time: null }, [smallRoom]);
    const cancelled = await newEvent({ event_date: "2002-01-09", status: "cancelled" }, [smallRoom]);
    const later = await newEvent({ event_date: "2002-01-12" }, [smallRoom]);

    // 02:00 on the 11th: the no-end-time event ended at midnight, the party not yet.
    expect(await complete("2002-01-11 02:00")).toBe(1);
    expect(await statusOf(noEnd)).toBe("completed");
    expect(await statusOf(party)).toBe("confirmed");

    expect(await complete("2002-01-11 03:00")).toBe(1);
    expect(await statusOf(party)).toBe("completed");
    expect(await statusOf(cancelled)).toBe("cancelled");
    expect(await statusOf(later)).toBe("confirmed");
    // A second run finds nothing new.
    expect(await complete("2002-01-11 03:00")).toBe(0);

    const { rows } = await db.query(
      "select actor_type, actor_id, details from public.audit_log where action = 'event_completed' and event_id = $1",
      [party],
    );
    expect(rows).toEqual([
      {
        actor_type: "system", actor_id: null,
        details: {
          event_date: "2002-01-10", event_type: "wedding", previous_status: "confirmed",
          changes: [{ field: "status", before: "confirmed", after: "completed" }],
        },
      },
    ]);
  });

  it("a mini event's reservation follows it into completed (and back when reopened)", async () => {
    const id = (await must(
      admin.rpc("create_event_full", {
        p_venue_id: venueId, p_couple_names: `Мини ${stamp}`, p_event_date: "2003-05-05", p_start_time: "18:00", p_end_time: "21:00",
        p_event_type: "birthday", p_status: "confirmed", p_guest_count_estimate: 10, p_room_ids: [smallRoom], p_contact_email: `mini-${stamp}@end.test`,
        p_contact_email_2: null, p_contact_phone: "070 999 888", p_total_price: 300, p_deposit_paid: null, p_username: `end-mini-${stamp}`,
        p_password: "a-strong-password-1", p_menu_template_ids: null, p_seating_mode: "mini",
      }),
    )) as unknown as string;
    const reservation = async () => (await must(admin.from("reservations").select("status").eq("event_id", id).single())).status;
    expect(await reservation()).toBe("reserved");
    await complete("2003-05-06 00:00");
    expect(await statusOf(id)).toBe("completed");
    expect(await reservation()).toBe("completed");
    await must(admin.from("events").update({ status: "confirmed" }).eq("id", id));
    expect(await reservation()).toBe("reserved");
  });

  it("a completed event is still erased after its six months", async () => {
    const id = await newEvent({ event_date: "2004-02-02", start_time: "18:00", end_time: "22:00" });
    await complete("2004-02-03 00:00");
    expect(await statusOf(id)).toBe("completed");
    const due = (await must(admin.rpc("due_retention_event_ids", { p_limit: 100000 }))) as unknown as string[];
    expect(due).toContain(id);
  });
});

describe("reports: final guests, deleted events, erased events (decision 5)", () => {
  it("guest number: sent numbers (estimate part apart), else confirmed, else estimate", async () => {
    const withNumbers = await newEvent({ event_date: "2032-06-01", guest_count_estimate: 200 });
    await must(admin.from("event_menu_submissions").insert({ event_id: withNumbers, sent_by: "x", counts: {}, menu_titles: {}, total: 50, source: "venue", sent_at: "2032-05-01T10:00:00Z" }));
    await must(admin.from("event_menu_submissions").insert({
      event_id: withNumbers, sent_by: "x", counts: {}, menu_titles: {}, total: 100, estimated_total: 20, no_meal_count: 5, source: "couple", sent_at: "2032-05-20T10:00:00Z",
    }));
    const confirmed = await newEvent({ event_date: "2032-06-02", guest_count_estimate: 200 });
    await must(admin.from("event_guests").insert([
      { event_id: confirmed, full_name: "Гостин 1", party_size: 3, rsvp_status: "confirmed" },
      { event_id: confirmed, full_name: "Гостин 2", party_size: 4, rsvp_status: "declined" },
    ]));
    const estimate = await newEvent({ event_date: "2032-06-03", guest_count_estimate: 80 });

    const { rows } = await db.query(
      "select id, guests, guests_source, guests_estimated from public.venue_report_events($1, '2032-06-01', '2032-06-03')",
      [venueId],
    );
    expect(rows).toEqual(expect.arrayContaining([
      { id: withNumbers, guests: 125, guests_source: "numbers", guests_estimated: 20 },
      { id: confirmed, guests: 3, guests_source: "confirmed", guests_estimated: 0 },
      { id: estimate, guests: 80, guests_source: "estimate", guests_estimated: 0 },
    ]));
  });

  it("a deleted event keeps a nameless record that the report still counts; an erased one keeps counting too", async () => {
    const from = "2033-03-01";
    const to = "2033-03-31";
    // Two halls, paid in full after the event.
    const deleted = await newEvent(
      { event_date: "2033-03-05", status: "completed", guest_count_estimate: 150, total_price: 100000, deposit_paid: 20000, amount_paid: 100000, contact_email: `x-${stamp}@end.test` },
      [bigRoom, smallRoom],
    );
    // Cancelled, deposit kept.
    await newEvent({ event_date: "2033-03-10", status: "cancelled", total_price: 80000, deposit_paid: 10000 });
    // Live, only the deposit so far: still owes 40.000.
    await newEvent({ event_date: "2033-03-20", total_price: 50000, deposit_paid: 10000 }, [smallRoom]);
    // Erased by retention: the business record stays.
    const erased = await newEvent({ event_date: "2033-03-25", total_price: 30000, deposit_paid: 30000, guest_count_estimate: 40 }, [smallRoom]);
    await must(admin.from("event_menu_submissions").insert({ event_id: erased, sent_by: "x", counts: {}, menu_titles: {}, total: 45, source: "couple" }));
    expect(await must(admin.rpc("erase_event_personal_data", { p_event_id: erased, p_reason: "retention" }))).toBe(true);

    expect(await must(admin.rpc("delete_event_as_manager", { p_event_id: deleted, p_venue_id: venueId, p_manager_name: "Менаџер" }))).toBe(true);
    const { rows: kept } = await db.query("select * from public.deleted_event_records where event_id = $1", [deleted]);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({
      venue_id: venueId, event_type: "wedding", status: "completed", total_price: "100000", deposit_paid: "20000", amount_paid: "100000",
      guests: 150, guests_source: "estimate",
    });
    expect([...kept[0].room_ids].sort()).toEqual([bigRoom, smallRoom].sort());
    // Nothing that names anyone.
    expect(JSON.stringify(kept[0])).not.toContain(`Пар ${stamp}`);
    expect(JSON.stringify(kept[0])).not.toContain(`x-${stamp}`);

    const report = await getReport(admin, venueId, { from, to });
    expect(report.totals).toMatchObject({
      events: 3, // deleted + live + erased; the cancelled one apart
      deleted: 1,
      contracted: 180000,
      paid: 150000, // 100.000 + 10.000 + 30.000 + the 10.000 kept from the cancelled one
      owed: 40000,
      guests: 150 + 45, // the live one has no guest number
    });
    expect(report.cancelled).toEqual({ count: 1, keptDeposits: 10000 });
    // The two-hall event is under both halls; the halls add up to more than the total.
    const big = report.byRoom.find((r) => r.roomId === bigRoom)!;
    const small = report.byRoom.find((r) => r.roomId === smallRoom)!;
    expect(big.events).toBe(1);
    expect(small.events).toBe(3);
  });

  it("a venue account deletion takes the kept records with it", async () => {
    const other = (await must(admin.from("venues").insert({ name: `Event End Other ${stamp}` }).select("id").single())).id as string;
    const ev = (await must(admin.from("events").insert({ venue_id: other, couple_names: "Б", event_date: "2033-04-01" }).select("id").single())).id;
    await must(admin.from("events").delete().eq("id", ev));
    expect((await db.query("select count(*)::int as n from public.deleted_event_records where venue_id = $1", [other])).rows[0].n).toBe(1);
    await must(admin.from("venues").delete().eq("id", other));
    expect((await db.query("select count(*)::int as n from public.deleted_event_records where venue_id = $1", [other])).rows[0].n).toBe(0);
  });
});
