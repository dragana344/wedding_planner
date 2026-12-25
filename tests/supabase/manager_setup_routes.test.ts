import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// 0190 (group C final review, part 2): halls, floor plans, table types and
// menus are written only by the manager routes (service role, audited with
// the manager's name and what changed); a hall or table with history is
// archived, never deleted with it; an archived hall takes no new bookings
// and can be restored; Известувања shows these actions as readable lines.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const EMAIL = `setup-${stamp}@test.local`;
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

import { POST as createRoomRoute } from "@/app/api/venue/rooms/route";
import { PATCH as patchRoomRoute, DELETE as deleteRoomRoute } from "@/app/api/venue/rooms/[roomId]/route";
import { POST as restoreRoomRoute } from "@/app/api/venue/rooms/[roomId]/restore/route";
import { POST as createTableTypeRoute } from "@/app/api/venue/rooms/[roomId]/table-types/route";
import { PATCH as patchTableTypeRoute } from "@/app/api/venue/rooms/[roomId]/table-types/[tableTypeId]/route";
import { POST as addElementRoute } from "@/app/api/venue/rooms/[roomId]/elements/route";
import { PATCH as patchElementRoute, DELETE as deleteElementRoute } from "@/app/api/venue/rooms/[roomId]/elements/[elementId]/route";
import { POST as layoutStepRoute } from "@/app/api/venue/rooms/[roomId]/layout-history/route";
import { POST as savePresetRoute } from "@/app/api/venue/rooms/[roomId]/presets/route";
import { POST as createItemRoute } from "@/app/api/venue/menus/items/route";
import { PATCH as patchItemRoute } from "@/app/api/venue/menus/items/[itemId]/route";
import { POST as createTemplateRoute } from "@/app/api/venue/menus/templates/route";
import { PATCH as patchTemplateRoute, DELETE as deleteTemplateRoute } from "@/app/api/venue/menus/templates/[templateId]/route";
import { POST as restoreTemplateRoute } from "@/app/api/venue/menus/templates/[templateId]/restore/route";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";
import { listRoomLayoutElements } from "@/lib/venue/floorplan";
import { listVenueNotifications } from "@/lib/venue/notifications";

function req(method: string, body?: unknown, token?: string, url = "http://localhost/x") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers[MANAGER_TOKEN_HEADER] = token;
  return new NextRequest(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });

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
async function table(roomId: string) {
  return (await must(admin.from("room_layout_elements").insert({ room_id: roomId, element_type: "table", x_cm: 0, y_cm: 0, width_cm: 150, length_cm: 150 }).select("id").single())).id as string;
}
async function booking(roomId: string, o: { date: string; status?: string; tables?: string[] }) {
  const id = (await must(
    admin.from("reservations").insert({
      venue_id: venueId, room_id: roomId, guest_name: "Гостин Тајно", phone: "071999888", date: o.date,
      start_time: "19:00", end_time: "22:00", party_size: 2, status: o.status ?? "reserved",
    }).select("id").single(),
  )).id as string;
  if (o.tables?.length) await must(admin.from("reservation_tables").insert(o.tables.map((t) => ({ reservation_id: id, layout_element_id: t }))).select("reservation_id"));
  return id;
}
async function lastAudit(action: string, target: string) {
  const { data } = await admin.from("audit_log").select("action, details, manager_name").eq("action", action).eq("target_id", target)
    .order("id", { ascending: false }).limit(1).maybeSingle();
  return data as { action: string; details: Record<string, unknown>; manager_name: string | null } | null;
}
async function staffClient(): Promise<SupabaseClient> {
  const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  return c;
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Setup ${stamp}` }).select("id").single()).data!.id;
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId });
  const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Менаџер Петар", p_password: "manager-pass-1", p_is_owner: true })).data as string;
  managerToken = (await createManagerElevation(venueId, managerId, "Менаџер Петар", true)).token;
});

afterAll(async () => {
  if (userId) await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().eq("id", venueId);
});

describe("no browser writes on halls, floor plans, table types and menus", () => {
  it("staff can read but not insert, update or delete any of them", async () => {
    const staff = await staffClient();
    const r = await room();
    const t = await table(r);
    const fixed = (await must(admin.from("room_fixed_elements").insert({ room_id: r, element_type: "wall", x_cm: 0, y_cm: 0, width_cm: 100, height_cm: 10 }).select("id").single())).id;
    const tt = (await must(admin.from("table_types").insert({ room_id: r, name: "R", shape: "round", seats: 8, width_cm: 150, length_cm: 150, quantity: 1 }).select("id").single())).id;
    const preset = (await must(admin.from("room_layout_presets").insert({ room_id: r, name: "П", snapshot: { fixed: [], elements: [] } }).select("id").single())).id;
    const item = (await must(admin.from("menu_items").insert({ venue_id: venueId, course: "main", name: "Пиле", tiers: ["special"] }).select("id").single())).id;
    const pkg = (await must(admin.from("menu_templates").insert({ venue_id: venueId, name: `Пакет ${stamp}` }).select("id").single())).id;
    await must(admin.from("menu_template_items").insert({ menu_template_id: pkg, menu_item_id: item }).select("menu_template_id"));

    const rows: [string, string, string, Record<string, unknown>, Record<string, unknown>][] = [
      ["rooms", "id", r, { name: "x" }, { venue_id: venueId, name: "Нова" }],
      ["room_layout_elements", "id", t, { x_cm: 5 }, { room_id: r, element_type: "stage", x_cm: 0, y_cm: 0, width_cm: 10, length_cm: 10 }],
      ["room_fixed_elements", "id", fixed, { x_cm: 5 }, { room_id: r, element_type: "wall", x_cm: 0, y_cm: 0, width_cm: 10, height_cm: 10 }],
      ["table_types", "id", tt, { seats: 2 }, { room_id: r, name: "N", shape: "round", seats: 4, width_cm: 90, length_cm: 90, quantity: 1 }],
      ["room_layout_presets", "id", preset, { name: "y" }, { room_id: r, name: "Друг", snapshot: { fixed: [], elements: [] } }],
      ["menu_items", "id", item, { price: 1 }, { venue_id: venueId, course: "main", name: "Ново", tiers: ["special"] }],
      ["menu_templates", "id", pkg, { name: "y" }, { venue_id: venueId, name: "Нов" }],
      ["menu_template_items", "menu_template_id", pkg, { menu_item_id: item }, { menu_template_id: pkg, menu_item_id: item }],
    ];
    for (const [tbl, key, id, patch, insert] of rows) {
      expect((await staff.from(tbl).select(key).eq(key, id)).data?.length, `${tbl} read`).toBeGreaterThan(0);
      expect((await staff.from(tbl).insert(insert)).error?.code, `${tbl} insert`).toBe("42501");
      expect((await staff.from(tbl).update(patch).eq(key, id)).error?.code, `${tbl} update`).toBe("42501");
      expect((await staff.from(tbl).delete().eq(key, id)).error?.code, `${tbl} delete`).toBe("42501");
    }
    // The floor plan's undo history too.
    expect((await staff.from("rooms").update({ layout_history: null }).eq("id", r)).error?.code).toBe("42501");
  });
});

describe("halls (manager routes)", () => {
  it("create and change: manager only, audited with the hall's name and what changed", async () => {
    expect((await createRoomRoute(req("POST", { name: "Тераса" }), ctx({}))).status).toBe(403);
    const created = await createRoomRoute(req("POST", { name: "Тераса", address: "Водно бб" }, managerToken), ctx({}));
    expect(created.status).toBe(200);
    const { room: hall } = await created.json();
    expect(hall).toMatchObject({ venue_id: venueId, name: "Тераса", address: "Водно бб" });
    expect(await lastAudit("room_created", hall.id)).toMatchObject({ manager_name: "Менаџер Петар", details: { name: "Тераса" } });

    const patch = (body: unknown, token?: string) => patchRoomRoute(req("PATCH", body, token), ctx({ roomId: hall.id }));
    expect((await patch({ width_cm: 1200 })).status).toBe(403);
    expect((await patch({ name: "Тераса 2", width_cm: 1200, height_cm: 900 }, managerToken)).status).toBe(200);
    expect(await lastAudit("room_updated", hall.id)).toMatchObject({
      manager_name: "Менаџер Петар",
      details: { name: "Тераса 2", changes: expect.arrayContaining([{ field: "name", before: "Тераса", after: "Тераса 2" }, { field: "width_cm", before: 2000, after: 1200 }]) },
    });
  });

  it("a hall with no history is deleted; one with any history is archived, kept on its events, refuses new bookings, and is restored", async () => {
    const empty = await room("Празна");
    let res = await deleteRoomRoute(req("DELETE", undefined, managerToken), ctx({ roomId: empty }));
    expect(await res.json()).toEqual({ result: "deleted" });
    expect((await admin.from("rooms").select("id").eq("id", empty)).data).toEqual([]);
    expect((await lastAudit("room_deleted", empty))?.details).toMatchObject({ past_events: 0, past_reservations: 0 });

    const r = await room("Стара");
    const t = await table(r);
    const old = await booking(r, { date: "2025-02-01", status: "completed", tables: [t] });
    res = await deleteRoomRoute(req("DELETE", undefined, managerToken), ctx({ roomId: r }));
    expect(await res.json()).toEqual({ result: "archived" });
    expect((await admin.from("reservation_tables").select("layout_element_id").eq("reservation_id", old)).data).toEqual([{ layout_element_id: t }]);

    // No new booking, event or reopened booking in an archived hall.
    await expect(booking(r, { date: "2099-02-01" })).rejects.toThrow(/е архивирана — изберете друга сала/);
    const ev = (await must(admin.from("events").insert({ venue_id: venueId, couple_names: "Пар", event_date: "2099-02-02" }).select("id").single())).id;
    expect((await admin.from("event_rooms").insert({ event_id: ev, room_id: r })).error?.message).toMatch(/е архивирана/);
    expect((await admin.from("reservations").update({ status: "reserved" }).eq("id", old)).error?.message).toMatch(/е архивирана/);

    expect((await restoreRoomRoute(req("POST"), ctx({ roomId: r }))).status).toBe(403);
    expect((await restoreRoomRoute(req("POST", undefined, managerToken), ctx({ roomId: r }))).status).toBe(200);
    expect((await restoreRoomRoute(req("POST", undefined, managerToken), ctx({ roomId: r }))).status).toBe(404);
    expect(await lastAudit("room_restored", r)).toMatchObject({ manager_name: "Менаџер Петар" });
    await booking(r, { date: "2099-02-01" });
  });
});

describe("floor plan and table types (manager routes)", () => {
  it("table types: create and change, manager only, with what changed", async () => {
    const r = await room();
    const body = { name: "Округла", shape: "round", seats: 10, width_cm: 180, length_cm: 180, quantity: 5 };
    expect((await createTableTypeRoute(req("POST", body), ctx({ roomId: r }))).status).toBe(403);
    const { tableType } = await (await createTableTypeRoute(req("POST", body, managerToken), ctx({ roomId: r }))).json();
    expect(tableType).toMatchObject({ room_id: r, seats: 10 });
    const res = await patchTableTypeRoute(req("PATCH", { ...body, seats: 12 }, managerToken), ctx({ roomId: r, tableTypeId: tableType.id }));
    expect(res.status).toBe(200);
    expect((await lastAudit("table_type_updated", tableType.id))?.details.changes).toEqual([{ field: "seats", before: 10, after: 12 }]);
  });

  it("elements: add, move and remove through the routes, each kept for undo and audited", async () => {
    const r = await room();
    const add = (body: unknown, token?: string) => addElementRoute(req("POST", body, token), ctx({ roomId: r }));
    const tableBody = { kind: "movable", element_type: "table", x_cm: 10, y_cm: 10, width_cm: 150, length_cm: 150 };
    expect((await add(tableBody)).status).toBe(403);
    const { element } = await (await add(tableBody, managerToken)).json();
    expect((await lastAudit("room_layout_edited", r))?.details).toMatchObject({ op: "add", element_type: "table", table_number: 1 });
    const { element: wall } = await (await add({ kind: "fixed", element_type: "wall", x_cm: 0, y_cm: 0, width_cm: 500, height_cm: 10 }, managerToken)).json();

    const move = await patchElementRoute(req("PATCH", { kind: "movable", x_cm: 300, y_cm: 40 }, managerToken), ctx({ roomId: r, elementId: element.id }));
    expect(move.status).toBe(200);
    expect((await lastAudit("room_layout_edited", r))?.details).toMatchObject({
      op: "move", changes: [{ field: "x_cm", before: 10, after: 300 }, { field: "y_cm", before: 10, after: 40 }],
    });
    const delWall = await deleteElementRoute(req("DELETE", undefined, managerToken, "http://localhost/x?kind=fixed"), ctx({ roomId: r, elementId: wall.id }));
    expect(delWall.status).toBe(200);
    expect((await admin.from("room_fixed_elements").select("id").eq("id", wall.id)).data).toEqual([]);

    // Three steps were kept: undo the wall's removal through the route.
    const undo = await layoutStepRoute(req("POST", { step: "undo" }, managerToken), ctx({ roomId: r }));
    expect(undo.status).toBe(200);
    expect((await undo.json()).fixed).toHaveLength(1);
  });

  it("a table with booking history is archived, not deleted: off the plan, its booking keeps it, no new claim, undo brings it back", async () => {
    const r = await room();
    const t = await table(r);
    const old = await booking(r, { date: "2025-03-01", status: "completed", tables: [t] });
    const res = await deleteElementRoute(req("DELETE", undefined, managerToken), ctx({ roomId: r, elementId: t }));
    expect(await res.json()).toEqual({ ok: true, archived: true });
    expect(await listRoomLayoutElements(r, admin)).toEqual([]);
    expect((await admin.from("reservation_tables").select("layout_element_id").eq("reservation_id", old)).data).toEqual([{ layout_element_id: t }]);
    expect(await lastAudit("room_element_archived", t)).toMatchObject({ manager_name: "Менаџер Петар" });

    const fresh = await booking(r, { date: "2099-03-01" });
    expect((await admin.from("reservation_tables").insert({ reservation_id: fresh, layout_element_id: t })).error?.message)
      .toBe("Масата повеќе не е во планот на салата — изберете друга.");
    expect((await admin.from("reservations").update({ status: "reserved" }).eq("id", old)).error?.message)
      .toBe("Масата повеќе не е во планот на салата — изберете друга.");

    expect((await layoutStepRoute(req("POST", { step: "undo" }, managerToken), ctx({ roomId: r }))).status).toBe(200);
    expect((await listRoomLayoutElements(r, admin)).map((e) => e.id)).toEqual([t]);
    // A table nobody ever booked is simply deleted.
    const unused = await table(r);
    expect(await (await deleteElementRoute(req("DELETE", undefined, managerToken), ctx({ roomId: r, elementId: unused }))).json()).toEqual({ ok: true, archived: false });
    expect((await admin.from("room_layout_elements").select("id").eq("id", unused)).data).toEqual([]);
  });

  it("saving a plan: manager only", async () => {
    const r = await room();
    expect((await savePresetRoute(req("POST", { name: "Стандарден" }), ctx({ roomId: r }))).status).toBe(403);
    const res = await savePresetRoute(req("POST", { name: "Стандарден" }, managerToken), ctx({ roomId: r }));
    expect(res.status).toBe(200);
    expect(await lastAudit("room_preset_saved", r)).toMatchObject({ details: { preset_name: "Стандарден" } });
  });
});

describe("menus (manager routes)", () => {
  it("dishes, prices and packages: manager only, with what changed; a package is restored", async () => {
    const dish = { course: "main", name: "Пастрмка", allergen_tags: [], is_vegetarian: false, is_vegan: false, price: 900 };
    expect((await createItemRoute(req("POST", dish), ctx({}))).status).toBe(403);
    const { item } = await (await createItemRoute(req("POST", dish, managerToken), ctx({}))).json();
    expect(item).toMatchObject({ venue_id: venueId, price: 900 });

    const patch = (body: unknown, token?: string) => patchItemRoute(req("PATCH", body, token), ctx({ itemId: item.id }));
    expect((await patch({ ...dish, price: 1000 })).status).toBe(403);
    expect((await patch({ ...dish, price: 1000 }, managerToken)).status).toBe(200);
    expect((await lastAudit("menu_item_updated", item.id))?.details).toMatchObject({ name: "Пастрмка", changes: [{ field: "price", before: 900, after: 1000 }] });
    // Only a photo this venue uploaded.
    expect((await patch({ ...dish, photo_path: "other-venue/x.jpg" }, managerToken)).status).toBe(400);

    const pkgBody = { name: "Свадбено", description: null, item_ids: [item.id] };
    expect((await createTemplateRoute(req("POST", pkgBody), ctx({}))).status).toBe(403);
    const { template } = await (await createTemplateRoute(req("POST", pkgBody, managerToken), ctx({}))).json();
    expect((await admin.from("menu_template_items").select("menu_item_id").eq("menu_template_id", template.id)).data).toEqual([{ menu_item_id: item.id }]);
    const upd = await patchTemplateRoute(req("PATCH", { ...pkgBody, name: "Свадбено 2", item_ids: [] }, managerToken), ctx({ templateId: template.id }));
    expect(upd.status).toBe(200);
    expect((await lastAudit("menu_template_updated", template.id))?.details.changes).toEqual([
      { field: "name", before: "Свадбено", after: "Свадбено 2" },
      { field: "dishes", before: ["Пастрмка"], after: [] },
    ]);

    // Archived because an event uses it; restored with Врати.
    const ev = (await must(admin.from("events").insert({ venue_id: venueId, couple_names: "Пар Тајно", event_date: "2099-05-05" }).select("id").single())).id;
    await must(admin.from("event_menu_templates").insert({ event_id: ev, menu_template_id: template.id }).select("event_id"));
    expect(await (await deleteTemplateRoute(req("DELETE", undefined, managerToken), ctx({ templateId: template.id }))).json()).toEqual({ result: "archived" });
    expect((await restoreTemplateRoute(req("POST"), ctx({ templateId: template.id }))).status).toBe(403);
    expect((await restoreTemplateRoute(req("POST", undefined, managerToken), ctx({ templateId: template.id }))).status).toBe(200);
    expect(await lastAudit("menu_template_restored", template.id)).toMatchObject({ details: { name: "Свадбено 2" } });
  });
});

describe("Известувања", () => {
  it("shows the manager's hall, floor-plan and menu actions as readable lines, without anyone's personal name", async () => {
    const items = await listVenueNotifications(admin, venueId, 200);
    const line = (title: string) => items.find((n) => n.title.startsWith(title));
    expect(line("Архивирана сала: Стара")?.detail).toBe("останува на минатите настани · од Менаџер Петар");
    expect(line("Вратена сала: Стара")?.detail).toBe("од Менаџер Петар");
    expect(line("Изменета сала: Тераса 2")?.detail).toMatch(/^Име: Тераса → Тераса 2 · Ширина \(см\): 2000 → 1200/);
    expect(line("Архивирана маса од планот")?.detail).toBe("Маса 1 · од Менаџер Петар");
    expect(line("Вратен чекор во планот")).toBeDefined();
    expect(line("Изменето јадење: Пастрмка")?.detail).toBe("Цена: 900\u00a0ден → 1.000\u00a0ден · од Менаџер Петар");
    expect(line("Изменет пакет: Свадбено 2")?.detail).toBe("Име: Свадбено → Свадбено 2 · Јадења: Пастрмка → - · од Менаџер Петар");
    expect(line("Архивиран пакет: Свадбено 2")).toBeDefined();
    expect(items.some((n) => n.kind === "venue_setup" && n.color === "grey")).toBe(true);
    // A table moved is shown only when filtering by the person.
    expect(items.some((n) => n.title.startsWith("Изменет план на сала"))).toBe(false);
    const mine = await listVenueNotifications(admin, venueId, 200, undefined, undefined, "Менаџер Петар");
    expect(mine.find((n) => n.title.startsWith("Изменет план на сала"))?.detail).toMatch(/^Маса 1 поместено · Позиција лево \(см\): 10 → 300/);
    expect(JSON.stringify(items.filter((n) => n.kind === "venue_setup"))).not.toMatch(/Тајно|071999888/);
  });
});
