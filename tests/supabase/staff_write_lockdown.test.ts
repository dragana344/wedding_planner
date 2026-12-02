import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// 0189 (group C final review, part 1): deletes of halls, floor-plan
// elements, table types, dishes and packages only through the audited
// manager routes, which refuse what is still in use; reservations are no
// longer updated from the browser and their tables are added only by the
// booking form's first insert; the tables route replaces them in one
// transaction; a mini event's reservation follows only a real move and a
// restore never silently drops its tables; paid ≥ deposit on the row; a
// discarded booking leaves no phantom "Нова резервација"; "Друго" reads
// "настан" in space messages.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const EMAIL = `lockdown-${stamp}@test.local`;
const PASSWORD = "staff-password-123";
let venueId: string;
let userId: string;
let managerToken: string;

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

import { DELETE as deleteRoomRoute } from "@/app/api/venue/rooms/[roomId]/route";
import { DELETE as deleteElementRoute } from "@/app/api/venue/rooms/[roomId]/elements/[elementId]/route";
import { DELETE as deleteTableTypeRoute } from "@/app/api/venue/rooms/[roomId]/table-types/[tableTypeId]/route";
import { POST as layoutStepRoute } from "@/app/api/venue/rooms/[roomId]/layout-history/route";
import { POST as loadPresetRoute } from "@/app/api/venue/rooms/[roomId]/presets/[presetId]/load/route";
import { DELETE as deleteTemplateRoute } from "@/app/api/venue/menus/templates/[templateId]/route";
import { DELETE as deleteItemRoute } from "@/app/api/venue/menus/items/[itemId]/route";
import { PATCH as financeRoute } from "@/app/api/venue/events/[eventId]/finance/route";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";
import { createReservation, updateReservationTables } from "@/lib/venue/reservations";
import { addRoomLayoutElementAs, moveRoomLayoutElementAs } from "../lib/room-writes";
import { recordAroundRoom } from "@/lib/venue/room-layout-history";
import { saveRoomPreset } from "@/lib/venue/room-presets";
import { updateEvent, type UpdateEventInput } from "@/lib/venue/events";
import { PAID_BELOW_DEPOSIT_ERROR } from "@/lib/venue/event-finance";
import { listVenueNotifications } from "@/lib/venue/notifications";

function req(url: string, method: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers[MANAGER_TOKEN_HEADER] = token;
  return new NextRequest(`http://localhost${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });

async function staffClient(): Promise<SupabaseClient> {
  const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  return c;
}

async function must<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

let seq = 0;
async function room(name = "Сала") {
  seq += 1;
  return (await must(admin.from("rooms").insert({ venue_id: venueId, name: `${name} ${seq}` }).select("id").single())).id as string;
}
async function table(roomId: string, second = 1) {
  return (await must(
    admin
      .from("room_layout_elements")
      .insert({ room_id: roomId, element_type: "table", x_cm: second * 200, y_cm: 0, width_cm: 150, length_cm: 150, created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString() })
      .select("id")
      .single(),
  )).id as string;
}
async function booking(roomId: string, o: { date?: string; start?: string; end?: string | null; status?: string; tables?: string[]; eventId?: string } = {}) {
  const id = (await must(
    admin
      .from("reservations")
      .insert({
        venue_id: venueId, room_id: roomId, guest_name: "Гостин Тајно", phone: "071999888", date: o.date ?? "2099-03-01",
        start_time: o.start ?? "19:00", end_time: o.end ?? "22:00", party_size: 2, status: o.status ?? "reserved", event_id: o.eventId ?? null,
      })
      .select("id")
      .single(),
  )).id as string;
  if (o.tables?.length) await must(admin.from("reservation_tables").insert(o.tables.map((t) => ({ reservation_id: id, layout_element_id: t }))).select("reservation_id"));
  return id;
}
async function fullEvent(roomId: string, date: string, extra: Record<string, unknown> = {}) {
  const id = (await must(
    admin.from("events").insert({ venue_id: venueId, couple_names: "Пар Тајно", event_date: date, start_time: "18:00", end_time: "23:00", event_type: "wedding", ...extra }).select("id").single(),
  )).id as string;
  await must(admin.from("event_rooms").insert({ event_id: id, room_id: roomId }).select("event_id"));
  return id;
}
async function lastAudit(action: string, target: string) {
  const { data } = await admin
    .from("audit_log")
    .select("action, details, manager_name, staff_name")
    .eq("action", action)
    .eq("target_id", target)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as { action: string; details: Record<string, unknown>; manager_name: string | null; staff_name: string | null } | null;
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Lockdown ${stamp}` }).select("id").single()).data!.id;
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId });
  const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Менаџерка Ева", p_password: "manager-pass-1", p_is_owner: true })).data as string;
  managerToken = (await createManagerElevation(venueId, managerId, "Менаџерка Ева", true)).token;
});

afterAll(async () => {
  if (userId) await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().eq("id", venueId);
});

describe("deleting halls, elements, table types and menus (manager routes)", () => {
  it("staff can't delete any of them from the browser", async () => {
    const staff = await staffClient();
    const r = await room();
    const t = await table(r);
    const tt = (await must(admin.from("table_types").insert({ room_id: r, name: "R", shape: "round", seats: 8, width_cm: 150, length_cm: 150, quantity: 1 }).select("id").single())).id;
    const item = (await must(admin.from("menu_items").insert({ venue_id: venueId, course: "main", name: "Пиле", tiers: ["special"] }).select("id").single())).id;
    const pkg = (await must(admin.from("menu_templates").insert({ venue_id: venueId, name: `Пакет ${stamp}` }).select("id").single())).id;
    for (const [tbl, id] of [["rooms", r], ["room_layout_elements", t], ["table_types", tt], ["menu_items", item], ["menu_templates", pkg]] as const) {
      expect((await staff.from(tbl).delete().eq("id", id)).error?.code, tbl).toBe("42501");
      expect((await admin.from(tbl).select("id").eq("id", id)).data, tbl).toHaveLength(1);
    }
  });

  it("a hall: manager only, refused while a live event or reservation is in it, audited with what history went", async () => {
    const r = await room("Голема");
    expect((await deleteRoomRoute(req(`/api/venue/rooms/${r}`, "DELETE"), ctx({ roomId: r }))).status).toBe(403);

    const live = await fullEvent(r, "2099-04-01");
    let res = await deleteRoomRoute(req(`/api/venue/rooms/${r}`, "DELETE", undefined, managerToken), ctx({ roomId: r }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Салата има закажани настани — прво преместете ги.");
    await admin.from("events").update({ status: "cancelled" }).eq("id", live);

    const t = await table(r);
    const active = await booking(r, { date: "2099-04-02", tables: [t] });
    res = await deleteRoomRoute(req(`/api/venue/rooms/${r}`, "DELETE", undefined, managerToken), ctx({ roomId: r }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Салата има закажани резервации — прво преместете ги.");
    expect((await admin.from("reservation_tables").select("layout_element_id").eq("reservation_id", active)).data).toHaveLength(1);

    // History only: a past event, the cancelled one, a cancelled booking.
    await admin.from("reservations").update({ status: "cancelled" }).eq("id", active);
    await fullEvent(r, "2020-04-01");
    res = await deleteRoomRoute(req(`/api/venue/rooms/${r}`, "DELETE", undefined, managerToken), ctx({ roomId: r }));
    // 0190: a hall with history is archived, never deleted with it.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: "archived" });
    expect((await admin.from("rooms").select("archived_at").eq("id", r).single()).data!.archived_at).toBeTruthy();
    expect((await admin.from("event_rooms").select("event_id").eq("room_id", r)).data).toHaveLength(2);
    expect((await admin.from("reservations").select("id").eq("room_id", r)).data).toHaveLength(1);
    const row = await lastAudit("room_archived", r);
    expect(row).toMatchObject({ manager_name: "Менаџерка Ева", details: { past_events: 2, past_reservations: 1 } });
    expect(String(row!.details.name)).toMatch(/^Голема/);
    expect(JSON.stringify(row)).not.toMatch(/Тајно|071999888/);

    // Another venue's hall is not found.
    const other = (await admin.from("venues").insert({ name: `Lockdown other ${stamp}` }).select("id").single()).data!.id;
    const foreign = (await admin.from("rooms").insert({ venue_id: other, name: "Туѓа" }).select("id").single()).data!.id;
    expect((await deleteRoomRoute(req(`/api/venue/rooms/${foreign}`, "DELETE", undefined, managerToken), ctx({ roomId: foreign }))).status).toBe(404);
    await admin.from("venues").delete().eq("id", other);
  });

  // A live event's seats point at its own copy of the layout (event_layout_elements,
  // 0138), so only reservations hold a room's table; room_elements_in_use also
  // checks seat rows on the room's element ids, as a guard for older data.
  it("an element: refused while a live reservation uses the table; otherwise gone and audited by number", async () => {
    const r = await room();
    const booked = await table(r, 1);
    await table(r, 2);
    const free = await table(r, 3);
    await booking(r, { date: "2099-05-01", tables: [booked] });

    const del = (id: string, token?: string) => deleteElementRoute(req(`/api/venue/rooms/${r}/elements/${id}`, "DELETE", undefined, token), ctx({ roomId: r, elementId: id }));
    expect((await del(free)).status).toBe(403);
    const res = await del(booked, managerToken);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Масата има закажани резервации — прво преместете ги.");

    expect((await del(free, managerToken)).status).toBe(200);
    expect((await admin.from("room_layout_elements").select("id").eq("id", free)).data).toEqual([]);
    expect((await lastAudit("room_element_deleted", free))).toMatchObject({
      manager_name: "Менаџерка Ева", details: { room_id: r, element_type: "table", table_role: "guest", table_number: 3 },
    });

    // A past reservation doesn't hold the table.
    const old = await table(r, 4);
    await booking(r, { date: "2020-05-01", tables: [old] });
    expect((await del(old, managerToken)).status).toBe(200);
  });

  it("a table type and the menus: manager only and audited; a package an event uses is archived (0181)", async () => {
    const r = await room();
    const tt = (await must(admin.from("table_types").insert({ room_id: r, name: "R", shape: "round", seats: 8, width_cm: 150, length_cm: 150, quantity: 3 }).select("id").single())).id;
    expect((await deleteTableTypeRoute(req("/x", "DELETE"), ctx({ roomId: r, tableTypeId: tt }))).status).toBe(403);
    expect((await deleteTableTypeRoute(req("/x", "DELETE", undefined, managerToken), ctx({ roomId: r, tableTypeId: tt }))).status).toBe(200);
    expect(await lastAudit("table_type_deleted", tt)).toMatchObject({ manager_name: "Менаџерка Ева", details: { room_id: r, seats: 8, quantity: 3 } });

    const used = (await must(admin.from("menu_templates").insert({ venue_id: venueId, name: `Користен ${stamp}` }).select("id").single())).id;
    const unused = (await must(admin.from("menu_templates").insert({ venue_id: venueId, name: `Некористен ${stamp}` }).select("id").single())).id;
    const ev = await fullEvent(r, "2099-06-01");
    await admin.from("event_menu_templates").insert({ event_id: ev, menu_template_id: used });
    expect((await deleteTemplateRoute(req("/x", "DELETE"), ctx({ templateId: used }))).status).toBe(403);
    let res = await deleteTemplateRoute(req("/x", "DELETE", undefined, managerToken), ctx({ templateId: used }));
    expect(await res.json()).toEqual({ result: "archived" });
    expect((await admin.from("menu_templates").select("archived_at").eq("id", used).single()).data!.archived_at).not.toBeNull();
    res = await deleteTemplateRoute(req("/x", "DELETE", undefined, managerToken), ctx({ templateId: unused }));
    expect(await res.json()).toEqual({ result: "deleted" });
    expect(await lastAudit("menu_template_archived", used)).toMatchObject({ manager_name: "Менаџерка Ева" });
    expect(await lastAudit("menu_template_deleted", unused)).toMatchObject({ manager_name: "Менаџерка Ева" });
    // An event's own custom menu isn't a package of the list.
    const custom = (await must(admin.from("menu_templates").insert({ venue_id: venueId, event_id: ev, name: "Сопствено" }).select("id").single())).id;
    expect((await deleteTemplateRoute(req("/x", "DELETE", undefined, managerToken), ctx({ templateId: custom }))).status).toBe(404);

    const item = (await must(admin.from("menu_items").insert({ venue_id: venueId, course: "main", name: "Риба", tiers: ["special"] }).select("id").single())).id;
    expect((await deleteItemRoute(req("/x", "DELETE"), ctx({ itemId: item }))).status).toBe(403);
    expect((await deleteItemRoute(req("/x", "DELETE", undefined, managerToken), ctx({ itemId: item }))).status).toBe(200);
    expect((await admin.from("menu_items").select("id").eq("id", item)).data).toEqual([]);
    expect(await lastAudit("menu_item_deleted", item)).toMatchObject({ manager_name: "Менаџерка Ева" });
  });
});

describe("floor plan undo/redo and loading a plan (manager routes)", () => {
  const step = (r: string, s: "undo" | "redo", token?: string) =>
    layoutStepRoute(req(`/api/venue/rooms/${r}/layout-history`, "POST", { step: s }, token), ctx({ roomId: r }));

  it("undo restores in place: a moved table comes back with its reservation still on it", async () => {
    const r = await room();
    const t = await table(r);
    const res = await booking(r, { date: "2099-07-01", tables: [t] });
    await recordAroundRoom(r, () => moveRoomLayoutElementAs(admin, t, 900, 900), admin);
    await recordAroundRoom(r, () => addRoomLayoutElementAs(admin, { room_id: r, element_type: "stage", x_cm: 0, y_cm: 400, width_cm: 300, length_cm: 200 }), admin);

    expect((await step(r, "undo")).status).toBe(403);
    let out = await step(r, "undo", managerToken);
    expect(out.status).toBe(200);
    expect((await out.json()).elements.map((e: { id: string }) => e.id)).toEqual([t]);
    out = await step(r, "undo", managerToken);
    const back = (await out.json()).elements[0];
    expect(back).toMatchObject({ id: t, x_cm: 200 });
    expect((await admin.from("reservation_tables").select("layout_element_id").eq("reservation_id", res)).data).toEqual([{ layout_element_id: t }]);
    expect((await step(r, "redo", managerToken)).status).toBe(200);
    expect(await lastAudit("room_layout_redone", r)).toMatchObject({ manager_name: "Менаџерка Ева" });
  });

  it("an undo that would remove a reserved table is refused", async () => {
    const r = await room();
    const added = await recordAroundRoom(
      r,
      () => addRoomLayoutElementAs(admin, { room_id: r, element_type: "table", x_cm: 0, y_cm: 0, width_cm: 150, length_cm: 150 }),
      admin,
    );
    await booking(r, { date: "2099-07-02", tables: [added.id] });
    const out = await step(r, "undo", managerToken);
    expect(out.status).toBe(400);
    expect((await out.json()).error).toBe("Тоа би избришало маса со закажани резервации — прво преместете ги.");
    expect((await admin.from("room_layout_elements").select("id").eq("id", added.id)).data).toHaveLength(1);
  });

  it("loading a saved plan: manager only, refused while a current table is booked", async () => {
    const r = await room();
    const t = await table(r);
    const preset = await saveRoomPreset(r, "План", admin);
    const load = (token?: string) => loadPresetRoute(req("/x", "POST", undefined, token), ctx({ roomId: r, presetId: preset.id }));
    expect((await load()).status).toBe(403);
    const res = await booking(r, { date: "2099-07-03", tables: [t] });
    let out = await load(managerToken);
    expect(out.status).toBe(409);
    expect((await out.json()).error).toMatch(/^Постојат резервации за моментално поставените маси/);
    await admin.from("reservations").update({ status: "cancelled" }).eq("id", res);
    out = await load(managerToken);
    expect(out.status).toBe(200);
    expect(await lastAudit("room_preset_loaded", r)).toMatchObject({ manager_name: "Менаџерка Ева", details: { preset_id: preset.id } });
  });
});

describe("reservations from the browser", () => {
  it("the booking form books several tables at once; nothing after that is writable from the browser", async () => {
    const staff = await staffClient();
    const r = await room();
    const [t1, t2, t3] = [await table(r, 1), await table(r, 2), await table(r, 3)];
    const made = await createReservation(
      { venue_id: venueId, room_id: r, guest_name: "Нов Гостин", phone: "070", date: "2099-08-01", start_time: "19:00", end_time: null, party_size: 4, server_name: "Марко", table_ids: [t1, t2] },
      staff,
    );
    expect(made.table_ids.sort()).toEqual([t1, t2].sort());

    // A second claim on it, an update, a delete: refused.
    expect((await staff.from("reservation_tables").insert({ reservation_id: made.id, layout_element_id: t3 })).error?.code).toBe("42501");
    expect((await staff.from("reservation_tables").update({ layout_element_id: t3 }).eq("reservation_id", made.id)).error?.code).toBe("42501");
    expect((await staff.from("reservation_tables").delete().eq("reservation_id", made.id)).error?.code).toBe("42501");
    expect((await staff.from("reservations").update({ party_size: 9 }).eq("id", made.id)).error?.code).toBe("42501");
    expect((await admin.from("reservation_tables").select("layout_element_id").eq("reservation_id", made.id)).data).toHaveLength(2);

    // An older table-less booking gets no tables from the browser either, nor a made-up creation time.
    const older = await booking(r, { date: "2099-08-02" });
    await admin.from("reservations").update({ created_at: "2020-01-01T00:00:00Z" }).eq("id", older);
    expect((await staff.from("reservation_tables").insert({ reservation_id: older, layout_element_id: t3 })).error?.code).toBe("42501");
    const { error: forged } = await staff.from("reservations").insert({
      venue_id: venueId, room_id: r, guest_name: "x", phone: "1", date: "2099-08-03", start_time: "12:00", party_size: 1, server_name: "Марко", created_at: "2099-01-01T00:00:00Z",
    });
    expect(forged?.code).toBe("42501");
  });

  it("replacing tables is one transaction: a taken table leaves the old ones in place", async () => {
    const r = await room();
    const [t1, t2, t3] = [await table(r, 1), await table(r, 2), await table(r, 3)];
    const mine = await booking(r, { date: "2099-08-10", tables: [t1] });
    await booking(r, { date: "2099-08-10", tables: [t2] });
    const { error } = await admin.rpc("replace_reservation_tables", { p_venue_id: venueId, p_reservation_id: mine, p_table_ids: [t3, t2] });
    expect(error).toMatchObject({ code: "23P01", hint: "space_conflict" });
    expect((await admin.from("reservation_tables").select("layout_element_id").eq("reservation_id", mine)).data).toEqual([{ layout_element_id: t1 }]);

    const updated = await updateReservationTables(mine, venueId, r, "2099-08-10", "19:00", "22:00", [t3], admin);
    expect(updated.table_ids).toEqual([t3]);
    // Another venue's id finds nothing.
    expect((await admin.rpc("replace_reservation_tables", { p_venue_id: crypto.randomUUID(), p_reservation_id: mine, p_table_ids: [] })).data).toBe(false);
  });

  it("a booking the form discarded leaves a matching row, and Известувања hides both", async () => {
    const staff = await staffClient();
    const r = await room();
    await expect(
      createReservation(
        { venue_id: venueId, room_id: r, guest_name: `Отфрлена ${stamp}`, phone: "070", date: "2099-08-20", start_time: "12:00", end_time: null, party_size: 2, server_name: "Јана", table_ids: ["00000000-0000-0000-0000-000000000000"] },
        staff,
      ),
    ).rejects.toThrow();
    const { data: rows } = await admin.from("audit_log").select("action, target_id, staff_name, details").eq("venue_id", venueId).eq("staff_name", "Јана").order("id");
    expect(rows!.map((x) => x.action)).toEqual(["reservation_created", "reservation_discarded"]);
    expect(rows![1].target_id).toBe(rows![0].target_id);
    expect(JSON.stringify(rows)).not.toContain("Отфрлена");
    const items = await listVenueNotifications(admin, venueId, 50, undefined, undefined, "Јана");
    expect(items.filter((n) => n.kind === "reservation_created")).toEqual([]);
  });
});

describe("a mini event's reservation follows a real move only", () => {
  async function mini(roomId: string, date: string, tables: string[]) {
    const id = (await must(
      admin.from("events").insert({ venue_id: venueId, couple_names: "Мини Тајно", event_date: date, start_time: "19:00", end_time: "22:00", event_type: "birthday", seating_mode: "mini" }).select("id").single(),
    )).id as string;
    await must(admin.from("event_rooms").insert({ event_id: id, room_id: roomId }).select("event_id"));
    const res = await booking(roomId, { date, start: "19:00", end: "22:00", eventId: id, tables });
    return { id, res };
  }
  const input = (roomId: string, o: Partial<UpdateEventInput>): UpdateEventInput => ({
    couple_names: "Мини Тајно", event_date: "2099-09-01", start_time: "19:00", end_time: "22:00", status: "confirmed", event_type: "birthday",
    guest_count_estimate: 20, room_ids: [roomId], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: null, ...o,
  });

  it("restoring a cancelled mini event while moving it checks the new slot, not the old one, and keeps its tables", async () => {
    const r = await room();
    const t = await table(r);
    const { id, res } = await mini(r, "2099-09-01", [t]);
    await admin.from("events").update({ status: "cancelled" }).eq("id", id);
    // Its table is taken at the old slot meanwhile.
    await booking(r, { date: "2099-09-01", start: "19:00", end: "22:00", tables: [t] });

    await updateEvent(id, venueId, input(r, { event_date: "2099-09-02" }), admin);
    const back = (await admin.from("reservations").select("status, date, reservation_tables(layout_element_id)").eq("id", res).single()).data!;
    expect(back).toMatchObject({ status: "reserved", date: "2099-09-02", reservation_tables: [{ layout_element_id: t }] });
  });

  it("restoring in place with a taken table is refused with the tables' message, nothing dropped", async () => {
    const r = await room();
    const t = await table(r);
    const { id, res } = await mini(r, "2099-09-05", [t]);
    await admin.from("events").update({ status: "cancelled" }).eq("id", id);
    await booking(r, { date: "2099-09-05", start: "20:00", end: "23:00", tables: [t] });

    await expect(updateEvent(id, venueId, input(r, { event_date: "2099-09-05" }), admin)).rejects.toThrow("Масата 1 е зафатена во тоа време.");
    expect((await admin.from("events").select("status").eq("id", id).single()).data!.status).toBe("cancelled");
    expect((await admin.from("reservation_tables").select("layout_element_id").eq("reservation_id", res)).data).toHaveLength(1);
  });

  it("an unrelated edit leaves an (old, misplaced) reservation where it is", async () => {
    const r = await room();
    const { id, res } = await mini(r, "2099-09-10", []);
    await admin.from("reservations").update({ start_time: "12:00", end_time: "14:00" }).eq("id", res);
    await updateEvent(id, venueId, input(r, { event_date: "2099-09-10", couple_names: "Друго Име" }), admin);
    expect((await admin.from("reservations").select("start_time").eq("id", res).single()).data!.start_time).toBe("12:00:00");
    // A real move takes it along.
    await updateEvent(id, venueId, input(r, { event_date: "2099-09-11" }), admin);
    expect((await admin.from("reservations").select("date, start_time").eq("id", res).single()).data).toEqual({ date: "2099-09-11", start_time: "19:00:00" });
  });
});

describe("small fixes", () => {
  it("paid in total can't fall below a raised deposit, even when the paid amount isn't sent", async () => {
    const r = await room();
    const ev = await fullEvent(r, "2099-10-01", { total_price: 1000, deposit_paid: 100, amount_paid: 150 });
    const res = await financeRoute(
      req(`/api/venue/events/${ev}/finance`, "PATCH", { total_price: 1000, deposit_paid: 200 }, managerToken),
      ctx({ eventId: ev }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(PAID_BELOW_DEPOSIT_ERROR);
    expect((await admin.from("events").select("deposit_paid, amount_paid").eq("id", ev).single()).data).toEqual({ deposit_paid: 100, amount_paid: 150 });
  });

  it("a space message names an 'Друго' event 'настан', never its own label", async () => {
    const { data } = await admin.rpc("space_type_label", { p_type: "other", p_label: "Ана и Марко" });
    expect(data).toBe("настан");
  });
});
