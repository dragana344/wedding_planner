// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createManagerElevation } from "@/lib/venue/manager-elevation";

// T0.7 (0237): the floor plan's lock is the server's, not only a hidden
// button, and a dish photo is attached only after the server read its bytes.

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => session.client }));

import { POST as unlock } from "@/app/api/venue/layout-unlock/route";
import { PATCH as patchRoom } from "@/app/api/venue/rooms/[roomId]/route";
import { POST as addElement } from "@/app/api/venue/rooms/[roomId]/elements/route";
import { PATCH as patchElement, DELETE as deleteElement } from "@/app/api/venue/rooms/[roomId]/elements/[elementId]/route";
import { POST as startPhoto } from "@/app/api/venue/menus/items/photo/route";
import { POST as confirmPhoto } from "@/app/api/venue/menus/items/photo/confirm/route";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const email = `layout-unlock-${stamp}@test.local`;
const LOCKED = "Фиксниот распоред е заклучен. Отклучете го со лозинката за распоред.";
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

let venueId: string;
let roomId: string;
let staffId: string;
let staff: SupabaseClient;
let owner: string;
let manager: string;

const req = (method: string, token: string | null, body?: unknown, query = "") =>
  new NextRequest(`http://localhost/api/venue/x${query}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { "x-venue-manager-token": token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const wall = { kind: "fixed", element_type: "wall", x_cm: 0, y_cm: 0, width_cm: 100, height_cm: 20 };

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Layout Unlock ${stamp}` }).select("id").single()).data!.id;
  roomId = (await admin.from("rooms").insert({ venue_id: venueId, name: "Сала" }).select("id").single()).data!.id;
  staffId = (await admin.auth.admin.createUser({ email, password: "staff-password-9", email_confirm: true })).data.user!.id;
  await admin.from("venue_staff").insert({ user_id: staffId, venue_id: venueId });
  staff = createClient(url, anonKey, { auth: { persistSession: false } });
  await staff.auth.signInWithPassword({ email, password: "staff-password-9" });
  session.client = staff;
  await admin.rpc("set_venue_layout_password", { p_venue_id: venueId, p_password: "4321" });
  const add = async (name: string, isOwner: boolean) =>
    (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: name, p_password: "manager-pass-1", p_is_owner: isOwner })).data as string;
  owner = (await createManagerElevation(venueId, await add("Сопственик", true), "Сопственик", true)).token;
  manager = (await createManagerElevation(venueId, await add("Менаџер", false), "Менаџер", false)).token;
});

afterAll(async () => {
  for (const folder of [venueId, `pending/${venueId}`]) {
    const { data } = await admin.storage.from("menu-item-photos").list(folder);
    const files = (data ?? []).filter((f) => f.id !== null).map((f) => `${folder}/${f.name}`);
    if (files.length) await admin.storage.from("menu-item-photos").remove(files);
  }
  await admin.auth.admin.deleteUser(staffId);
  await admin.from("venues").delete().eq("id", venueId);
});

describe("the fixed layout's lock", () => {
  it("refuses a manager who hasn't unlocked every fixed change, but not tables or the hall's name", async () => {
    const seeded = (await admin.from("room_fixed_elements").insert({ room_id: roomId, element_type: "wall", x_cm: 0, y_cm: 0, width_cm: 100, height_cm: 20 }).select("id").single()).data!.id;
    const one = { params: { roomId, elementId: seeded } };
    for (const res of [
      await addElement(req("POST", manager, wall), { params: { roomId } }),
      await patchElement(req("PATCH", manager, { kind: "fixed", x_cm: 5 }), one),
      await deleteElement(req("DELETE", manager, undefined, "?kind=fixed"), one),
      await patchRoom(req("PATCH", manager, { width_cm: 3000, height_cm: 1000 }), { params: { roomId } }),
    ]) {
      expect(res.status).toBe(423);
      expect(await res.json()).toEqual({ error: LOCKED });
    }
    expect((await admin.from("room_fixed_elements").select("id, x_cm").eq("room_id", roomId)).data).toEqual([{ id: seeded, x_cm: 0 }]);

    const stage = await addElement(req("POST", manager, { kind: "movable", element_type: "stage", x_cm: 0, y_cm: 0, width_cm: 200, length_cm: 150 }), { params: { roomId } });
    expect(stage.status).toBe(200);
    expect((await patchRoom(req("PATCH", manager, { name: "Голема сала" }), { params: { roomId } })).status).toBe(200);
  });

  it("the right PIN opens it for that manager login only; a wrong one doesn't", async () => {
    expect((await unlock(req("POST", null, { password: "4321" }), { params: {} })).status).toBe(403);
    expect((await unlock(req("POST", manager, { password: "0000" }), { params: {} })).status).toBe(400);
    expect((await addElement(req("POST", manager, wall), { params: { roomId } })).status).toBe(423);

    expect((await unlock(req("POST", manager, { password: "4321" }), { params: {} })).status).toBe(200);
    expect((await addElement(req("POST", manager, wall), { params: { roomId } })).status).toBe(200);
    expect((await patchRoom(req("PATCH", manager, { width_cm: 3000, height_cm: 1500 }), { params: { roomId } })).status).toBe(200);

    const { data: row } = await admin.from("venue_managers").select("id").eq("venue_id", venueId).eq("name", "Менаџер").single();
    const nextLogin = (await createManagerElevation(venueId, row!.id, "Менаџер", false)).token;
    expect((await addElement(req("POST", nextLogin, wall), { params: { roomId } })).status).toBe(423);
  });

  it("the owner needs no PIN", async () => {
    expect((await unlock(req("POST", owner, {}), { params: {} })).status).toBe(200);
    expect((await addElement(req("POST", owner, wall), { params: { roomId } })).status).toBe(200);
  });

  it("stops PIN guessing after ten tries", async () => {
    let status = 0;
    for (let i = 0; i < 11 && status !== 429; i++) status = (await unlock(req("POST", manager, { password: String(1000 + i) }), { params: {} })).status;
    expect(status).toBe(429);
  });
});

describe("a dish photo", () => {
  async function upload(bytes: Uint8Array) {
    const start = await startPhoto(req("POST", manager), { params: {} });
    expect(start.status).toBe(200);
    const { path, token } = await start.json();
    const { error } = await createClient(url, anonKey, { auth: { persistSession: false } })
      .storage.from("menu-item-photos")
      .uploadToSignedUrl(path, token, new Blob([bytes as BlobPart], { type: "image/png" }));
    expect(error).toBeNull();
    return path as string;
  }

  it("needs a manager for both steps", async () => {
    expect((await startPhoto(req("POST", null), { params: {} })).status).toBe(403);
    expect((await confirmPhoto(req("POST", null, { path: `pending/${venueId}/x` }), { params: {} })).status).toBe(403);
  });

  it("is accepted when its bytes are an image, under the venue's folder", async () => {
    const res = await confirmPhoto(req("POST", manager, { path: await upload(PNG) }), { params: {} });
    expect(res.status).toBe(200);
    expect((await res.json()).path).toMatch(new RegExp(`^${venueId}/[0-9a-f-]{36}\\.png$`));
  });

  it("is refused and removed when it only claims to be one", async () => {
    const path = await upload(new TextEncoder().encode("<script>alert(1)</script>"));
    const res = await confirmPhoto(req("POST", manager, { path }), { params: {} });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/не е поддржана слика/);
    expect((await admin.storage.from("menu-item-photos").list(`pending/${venueId}`)).data).toEqual([]);
  });

  it("is refused from another venue's pending folder", async () => {
    const other = "00000000-0000-4000-8000-000000000000";
    const res = await confirmPhoto(req("POST", manager, { path: `pending/${other}/${other}` }), { params: {} });
    expect(res.status).toBe(400);
  });
});
