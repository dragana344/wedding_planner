import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Decision 6 (0188): audit rows say what changed (never names or contact
// values), and every staff action without a manager login carries the
// person's typed name, which Известувања can filter by. Plus the nightly
// "Завршен" job completing an event only once (C3 leftover).

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const EMAIL = `audit-changes-${stamp}@test.local`;
const PASSWORD = "staff-password-123";
let venueId: string;
let userId: string;
let managerToken: string;
let bigRoom: string;
let terrace: string;
let tables: string[];

vi.mock("@/lib/supabase/server", async () => {
  const { createClient: create } = await import("@supabase/supabase-js");
  return {
    createServerSupabaseClient: async () => {
      const c = create(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      await c.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
      return c;
    },
  };
});

import { PATCH as updateRoute } from "@/app/api/venue/events/[eventId]/route";
import { PATCH as contactRoute } from "@/app/api/venue/events/[eventId]/contact/route";
import { PATCH as financeRoute } from "@/app/api/venue/events/[eventId]/finance/route";
import { PATCH as statusRoute } from "@/app/api/venue/events/[eventId]/status/route";
import { PATCH as reservationRoute, DELETE as reservationDelete } from "@/app/api/venue/reservations/[reservationId]/route";
import { PUT as tablesRoute } from "@/app/api/venue/reservations/[reservationId]/tables/route";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";
import { STAFF_NAME_HEADER, encodeStaffName } from "@/lib/venue/staff-name";
import { listAuditPeople, listVenueNotifications } from "@/lib/venue/notifications";

function req(url: string, method: string, body: unknown, opts: { token?: string; staff?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers[MANAGER_TOKEN_HEADER] = opts.token;
  if (opts.staff) headers[STAFF_NAME_HEADER] = encodeStaffName(opts.staff);
  return new NextRequest(`http://localhost${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const eventCtx = (eventId: string) => ({ params: Promise.resolve({ eventId }) });
const resCtx = (reservationId: string) => ({ params: Promise.resolve({ reservationId }) });

async function staffClient() {
  const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  return c;
}

async function lastAudit(action: string, target: string) {
  const { data, error } = await admin
    .from("audit_log")
    .select("action, details, manager_name, staff_name, actor_name")
    .eq("action", action)
    .eq("target_id", target)
    .order("id", { ascending: false })
    .limit(1)
    .single();
  if (error) throw error;
  return data as { action: string; details: Record<string, unknown>; manager_name: string | null; staff_name: string | null; actor_name: string | null };
}

async function newEvent(overrides: Record<string, unknown> = {}) {
  const { data, error } = await admin
    .from("events")
    .insert({
      venue_id: venueId, couple_names: "Ана & Марко", event_date: "2031-06-12", start_time: "18:00", end_time: "23:00",
      status: "confirmed", event_type: "wedding", contact_email: "ana@primer.mk", contact_phone: "070 123 456", ...overrides,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

async function newReservation(date: string, overrides: Record<string, unknown> = {}) {
  const { data, error } = await admin
    .from("reservations")
    .insert({ venue_id: venueId, room_id: terrace, guest_name: "Гостин Тајно", phone: "071999888", date, start_time: "12:00", end_time: "14:00", party_size: 2, ...overrides })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Audit Changes ${stamp}` }).select("id").single()).data!.id;
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId });
  const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Менаџерка Ева", p_password: "manager-pass-1", p_is_owner: true })).data as string;
  managerToken = (await createManagerElevation(venueId, managerId, "Менаџерка Ева", true)).token;
  bigRoom = (await admin.from("rooms").insert({ venue_id: venueId, name: "Голема" }).select("id").single()).data!.id;
  terrace = (await admin.from("rooms").insert({ venue_id: venueId, name: "Тераса" }).select("id").single()).data!.id;
  // Distinct created_at, so the floor-plan numbers (created_at, id) are 1, 2, 3 in this order.
  const rows = [0, 1, 2].map((i) => ({
    room_id: terrace, element_type: "table", x_cm: i * 200, y_cm: 0, width_cm: 150, length_cm: 150,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
  }));
  tables = (await admin.from("room_layout_elements").insert(rows).select("id, created_at").order("created_at")).data!.map((t) => t.id);
});

afterAll(async () => {
  if (userId) await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().eq("id", venueId);
});

describe("what changed (event edits)", () => {
  it("the full edit keeps date and hall (by name) before → after, and only that the names changed", async () => {
    const eventId = await newEvent();
    await admin.from("event_rooms").insert({ event_id: eventId, room_id: bigRoom });
    const res = await updateRoute(
      req(`/api/venue/events/${eventId}`, "PATCH", {
        couple_names: "Ана & Петар", event_date: "2031-06-19", start_time: "18:00", end_time: "23:00", status: "confirmed",
        event_type: "wedding", guest_count_estimate: null, room_ids: [terrace], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: null,
      }, { token: managerToken }),
      eventCtx(eventId),
    );
    expect(res.status).toBe(200);
    const row = await lastAudit("event_updated", eventId);
    expect(row.manager_name).toBe("Менаџерка Ева");
    expect(row.staff_name).toBeNull();
    expect(row.actor_name).toBe("Менаџерка Ева");
    expect(row.details.changes).toEqual([
      { field: "couple_names", changed: true },
      { field: "event_date", before: "2031-06-12", after: "2031-06-19" },
      { field: "rooms", before: ["Голема"], after: ["Тераса"] },
    ]);
    const text = JSON.stringify(row.details);
    for (const secret of ["Ана", "Марко", "Петар"]) expect(text).not.toContain(secret);

    const [item] = await listVenueNotifications(admin, venueId, 50, undefined, undefined, "Менаџерка Ева");
    expect(item.title).toBe("Изменет настан: Ана & Петар"); // the name comes from the event, never the log
    expect(item.detail).toBe("имиња променети · Датум: 12.06.2031 → 19.06.2031 · Сала: Голема → Тераса · од Менаџерка Ева");
  });

  it("contact edits say only 'контакт променет'; money and status keep before → after", async () => {
    const eventId = await newEvent({ total_price: 100000, deposit_paid: 20000 });
    const contact = await contactRoute(
      req(`/api/venue/events/${eventId}/contact`, "PATCH", { contact_email: "nova@primer.mk", contact_email_2: null, contact_phone: "070 123 456" }, { token: managerToken }),
      eventCtx(eventId),
    );
    expect(contact.status).toBe(200);
    const contactRow = await lastAudit("event_contact_updated", eventId);
    expect(contactRow.details.changes).toEqual([{ field: "contact", changed: true }]);
    expect(JSON.stringify(contactRow.details)).not.toMatch(/primer|070/);

    const finance = await financeRoute(
      req(`/api/venue/events/${eventId}/finance`, "PATCH", { total_price: 120000, deposit_paid: 20000, amount_paid: 50000 }, { token: managerToken }),
      eventCtx(eventId),
    );
    expect(finance.status).toBe(200);
    expect((await lastAudit("event_finance_updated", eventId)).details.changes).toEqual([
      { field: "total_price", before: 100000, after: 120000 },
      { field: "amount_paid", before: null, after: 50000 },
    ]);

    const status = await statusRoute(req(`/api/venue/events/${eventId}/status`, "PATCH", { status: "preparation" }, { token: managerToken }), eventCtx(eventId));
    expect(status.status).toBe(200);
    expect((await lastAudit("event_updated", eventId)).details.changes).toEqual([{ field: "status", before: "confirmed", after: "preparation" }]);
  });
});

describe("staff name on every staff action (reservations)", () => {
  it("refuses a status change or hard delete without a name (no manager login)", async () => {
    const id = await newReservation("2031-07-01");
    const res = await reservationRoute(req(`/api/venue/reservations/${id}`, "PATCH", { status: "seated" }), resCtx(id));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Внесете го вашето име.");
    const blank = await reservationRoute(req(`/api/venue/reservations/${id}`, "PATCH", { status: "seated" }, { staff: "   " }), resCtx(id));
    expect(blank.status).toBe(400);
    const tooLong = await reservationRoute(req(`/api/venue/reservations/${id}`, "PATCH", { status: "seated" }, { staff: "М".repeat(41) }), resCtx(id));
    expect(tooLong.status).toBe(400);
    expect((await admin.from("reservations").select("status").eq("id", id).single()).data!.status).toBe("reserved");

    await admin.from("reservations").update({ status: "cancelled" }).eq("id", id);
    const del = await reservationDelete(req(`/api/venue/reservations/${id}`, "DELETE", undefined), resCtx(id));
    expect(del.status).toBe(400);
    expect((await admin.from("reservations").select("id").eq("id", id)).data).toHaveLength(1);
  });

  it("stores the typed name on seated, guests left, cancel, restore and hard delete — no guest name in the row", async () => {
    const id = await newReservation("2031-07-02");
    const step = async (status: string, staff: string) => {
      const res = await reservationRoute(req(`/api/venue/reservations/${id}`, "PATCH", { status }, { staff }), resCtx(id));
      expect(res.status, status).toBe(200);
    };
    await step("seated", "Марко");
    const seated = await lastAudit("reservation_seated", id);
    expect(seated.staff_name).toBe("Марко");
    expect(seated.actor_name).toBe("Марко");
    expect(seated.manager_name).toBeNull();
    expect(seated.details.changes).toEqual([{ field: "reservation_status", before: "reserved", after: "seated" }]);

    await step("cancelled", "Сара");
    expect((await lastAudit("reservation_cancelled", id)).staff_name).toBe("Сара");
    await step("reserved", "  Сара  ");
    expect((await lastAudit("reservation_restored", id)).staff_name).toBe("Сара");
    await step("seated", "Марко");
    await step("completed", "Марко");
    expect((await lastAudit("reservation_completed", id)).staff_name).toBe("Марко");

    const del = await reservationDelete(req(`/api/venue/reservations/${id}`, "DELETE", undefined, { staff: "Ива" }), resCtx(id));
    expect(del.status).toBe(200);
    const deleted = await lastAudit("reservation_deleted", id);
    expect(deleted.staff_name).toBe("Ива");
    expect(JSON.stringify(deleted.details)).not.toMatch(/Тајно|071999888/);
  });

  it("a manager login needs no staff name and is named as the manager (a sent staff name is ignored)", async () => {
    const id = await newReservation("2031-07-03");
    const res = await reservationRoute(req(`/api/venue/reservations/${id}`, "PATCH", { status: "seated" }, { token: managerToken, staff: "Марко" }), resCtx(id));
    expect(res.status).toBe(200);
    const row = await lastAudit("reservation_seated", id);
    expect(row.manager_name).toBe("Менаџерка Ева");
    expect(row.staff_name).toBeNull();
  });

  it("a booking from the browser needs the staff name (Келнер) and records it on reservation_created", async () => {
    const staff = await staffClient();
    const base = { venue_id: venueId, room_id: terrace, guest_name: "Тајна Гостинка", phone: "071222333", date: "2031-07-04", start_time: "12:00", party_size: 2 };
    const missing = await staff.from("reservations").insert(base).select("id").single();
    expect(missing.error?.hint).toBe("staff_name_required");
    const long = await staff.from("reservations").insert({ ...base, server_name: "М".repeat(41) }).select("id").single();
    expect(long.error?.hint).toBe("staff_name_required");

    const ok = await staff.from("reservations").insert({ ...base, server_name: "  Марко " }).select("id, server_name").single();
    expect(ok.error).toBeNull();
    expect(ok.data!.server_name).toBe("Марко");
    const row = await lastAudit("reservation_created", ok.data!.id);
    expect(row.staff_name).toBe("Марко");
    expect(JSON.stringify(row.details)).not.toMatch(/Тајна|071222333/);
  });

  it("a mini event's tables: name required, changes stored as floor-plan numbers", async () => {
    const id = await newReservation("2031-07-05", { start_time: "19:00", end_time: "22:00" });
    await admin.from("reservation_tables").insert({ reservation_id: id, layout_element_id: tables[0] });
    const noName = await tablesRoute(req(`/api/venue/reservations/${id}/tables`, "PUT", { table_ids: [tables[1]] }), resCtx(id));
    expect(noName.status).toBe(400);

    const res = await tablesRoute(req(`/api/venue/reservations/${id}/tables`, "PUT", { table_ids: [tables[1], tables[2]] }, { staff: "Сара" }), resCtx(id));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { table_ids: string[] }).table_ids.sort()).toEqual([tables[1], tables[2]].sort());
    const row = await lastAudit("reservation_tables_changed", id);
    expect(row.staff_name).toBe("Сара");
    expect(row.details.changes).toEqual([{ field: "tables", before: ["1"], after: ["2", "3"] }]);

    const otherHall = (await admin.from("room_layout_elements").insert({ room_id: bigRoom, element_type: "table", x_cm: 0, y_cm: 0, width_cm: 100, length_cm: 100 }).select("id").single()).data!.id;
    const foreign = await tablesRoute(req(`/api/venue/reservations/${id}/tables`, "PUT", { table_ids: [otherHall] }, { staff: "Сара" }), resCtx(id));
    expect(foreign.status).toBe(400);
  });

  it("Известувања filters by one person, manager or staff, and lists both names", async () => {
    const people = await listAuditPeople(venueId, { managerNames: true });
    expect(people).toEqual(expect.arrayContaining(["Менаџерка Ева", "Марко", "Сара", "Ива"]));
    const typed = await listAuditPeople(venueId, { managerNames: false });
    expect(typed).toEqual(expect.arrayContaining(["Марко", "Сара", "Ива"]));
    expect(typed).not.toContain("Менаџерка Ева");

    const marko = await listVenueNotifications(admin, venueId, 50, undefined, undefined, "Марко");
    expect(marko.length).toBeGreaterThan(0);
    expect(marko.every((n) => n.detail?.endsWith("од Марко"))).toBe(true);
    // One person's view also lists the day-to-day steps.
    expect(marko.map((n) => n.kind)).toEqual(expect.arrayContaining(["reservation_seated", "reservation_completed", "reservation_created"]));
    const all = await listVenueNotifications(admin, venueId, 200);
    expect(all.some((n) => n.kind === "reservation_seated")).toBe(false);
    expect(all.some((n) => n.kind === "reservation_tables_changed" && n.detail?.includes("Маси: 1 → 2, 3"))).toBe(true);
  });
});

describe("automatic Завршен completes an event only once", () => {
  it("leaves an event a manager reopened alone on the next nightly run", async () => {
    const eventId = await newEvent({ event_date: "2030-01-10", start_time: "18:00", end_time: "23:00" });
    const first = await admin.rpc("complete_ended_events", { p_now: "2030-01-11T03:00:00", p_venue_id: venueId });
    expect(first.error).toBeNull();
    expect(first.data).toBeGreaterThanOrEqual(1);
    const done = (await admin.from("events").select("status, auto_completed_at").eq("id", eventId).single()).data!;
    expect(done.status).toBe("completed");
    expect(done.auto_completed_at).not.toBeNull();
    expect((await lastAudit("event_completed", eventId)).details.changes).toEqual([{ field: "status", before: "confirmed", after: "completed" }]);

    await admin.from("events").update({ status: "confirmed" }).eq("id", eventId);
    const second = await admin.rpc("complete_ended_events", { p_now: "2030-01-12T03:00:00", p_venue_id: venueId });
    expect(second.error).toBeNull();
    expect((await admin.from("events").select("status").eq("id", eventId).single()).data!.status).toBe("confirmed");
    const rows = await admin.from("audit_log").select("id").eq("event_id", eventId).eq("action", "event_completed");
    expect(rows.data).toHaveLength(1);
  });
});
