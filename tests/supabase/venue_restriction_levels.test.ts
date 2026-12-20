// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createCoupleSession } from "@/lib/couple/session-token";
import { checkCoupleSession } from "@/lib/couple/session-verify";
import { getOrCreateAlbumToken } from "@/lib/media/album";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";

// Group E decision 4 (0205): the venue restriction levels. Venue routes
// authenticate through the cookie-bound server client; here it is a
// supabase-js client signed in as the test's staff user.
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => session.client }));

import { POST as login } from "@/app/api/couple/login/route";
import { POST as rsvp } from "@/app/api/invite/[slug]/rsvp/route";
import { POST as startPhoto } from "@/app/api/e/[token]/photos/route";
import { POST as confirmPhoto } from "@/app/api/e/[token]/photos/confirm/route";
import { POST as createRoom } from "@/app/api/venue/rooms/route";
import { PATCH as patchReservation } from "@/app/api/venue/reservations/[reservationId]/route";
import { POST as venueSupport } from "@/app/api/venue/support/route";
import { POST as seating } from "@/app/api/venue/events/[eventId]/seating/route";
import { POST as regeneratePassword } from "@/app/api/venue/events/[eventId]/regenerate-password/route";
import { POST as eraseEvent } from "@/app/api/venue/privacy/erase-event/route";
import { POST as addOrganizer } from "@/app/api/venue/events/[eventId]/organizers/route";
import { PATCH as resetOrganizer, DELETE as removeOrganizer } from "@/app/api/venue/events/[eventId]/organizers/[organizerId]/route";
import { POST as sharedLogin } from "@/app/api/venue/events/[eventId]/organizers/shared-login/route";
import { createManagerElevation, validateManagerElevation } from "@/lib/venue/manager-elevation";
import { POST as deleteAccount } from "@/app/api/venue/privacy/delete-account/route";
import { POST as coupleChecklist } from "@/app/api/couple/checklist/route";
import { POST as coupleSupport } from "@/app/api/couple/support/route";
import { getVenueAccess } from "@/lib/venue/venue-access";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const guest = createClient(url, anonKey, { auth: { persistSession: false } });
const stamp = Date.now();
const slug = `rl${stamp}`.slice(0, 20);
const email = `restrict-${stamp}@test.local`;
const READ_ONLY = "Сметката е само за читање - контактирајте нè.";
const COUPLE_READ_ONLY = "Локалот е привремено во режим само за читање.";
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0]);

let venueId: string;
let eventId: string;
let roomId: string;
let reservationId: string;
let staffId: string;
let staff: SupabaseClient;
let albumToken: string;

async function setLevel(level: "none" | "warning" | "read_only" | "blocked") {
  const { error } = await admin.from("venues").update({ restriction: level, restriction_reason: level === "none" ? null : "тест" }).eq("id", venueId);
  if (error) throw error;
}

const json = (method: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Restriction Venue" }).select("id").single()).data!.id;
  roomId = (await admin.from("rooms").insert({ venue_id: venueId, name: "Сала" }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Ро & Тест", event_date: "2027-10-01" }).select("id").single()).data!.id;
  reservationId = (
    await admin
      .from("reservations")
      .insert({ venue_id: venueId, room_id: roomId, guest_name: "Гостин", phone: "070000000", date: "2027-09-01", start_time: "19:00", party_size: 4 })
      .select("id")
      .single()
  ).data!.id;
  const { error: credError } = await admin.rpc("create_event_credentials", { p_event_id: eventId, p_username: `rl-${stamp}`, p_password: "long-enough-77" });
  if (credError) throw credError;
  await admin.from("event_invitations").insert({ event_id: eventId, template_id: "romantic-floral", public_slug: slug });
  albumToken = await getOrCreateAlbumToken(eventId);
  staffId = (await admin.auth.admin.createUser({ email, password: "staff-password-9", email_confirm: true })).data.user!.id;
  await admin.from("venue_staff").insert({ user_id: staffId, venue_id: venueId });
  staff = createClient(url, anonKey, { auth: { persistSession: false } });
  await staff.auth.signInWithPassword({ email, password: "staff-password-9" });
  session.client = staff;
});

afterAll(async () => {
  await admin.auth.admin.deleteUser(staffId);
  await admin.from("venues").delete().eq("id", venueId);
  await drainStorageCleanupQueue();
});

describe("my_venue_restriction and getVenueAccess", () => {
  it("tell staff their level (none for anyone else) and carry the reason to the panel", async () => {
    await setLevel("warning");
    expect((await staff.rpc("my_venue_restriction")).data).toBe("warning");
    // 0208: only signed-in users may ask (SECURITY DEFINER, not for anon).
    const anon = await guest.rpc("my_venue_restriction");
    expect(anon.data).toBeNull();
    expect(anon.error?.code).toBe("42501");
    expect(await getVenueAccess(staff)).toEqual({
      status: "ok",
      venue: { id: venueId, name: "Restriction Venue" },
      restriction: "warning",
      restrictionReason: "тест",
    });
    await setLevel("none");
    expect(await getVenueAccess(staff)).toMatchObject({ status: "ok", restriction: "none", restrictionReason: null });
  });
});

describe("warning: everything works", () => {
  it("lets the browser's booking insert and the venue routes through", async () => {
    await setLevel("warning");
    const { error } = await staff
      .from("reservations")
      .insert({ venue_id: venueId, room_id: roomId, guest_name: "Нов", phone: "071", date: "2027-09-02", start_time: "19:00", party_size: 2, server_name: "Ана" });
    expect(error).toBeNull();
    // The route itself runs: without a manager login it asks for one.
    const res = await createRoom(json("POST", "/api/venue/rooms", { name: "Нова сала" }), { params: {} });
    expect((await res.json()).error).not.toBe(READ_ONLY);
  });
});

describe("read-only: look and export, no changes", () => {
  beforeAll(() => setLevel("read_only"));

  it("staff still read their data through RLS", async () => {
    expect((await staff.from("events").select("id").eq("venue_id", venueId)).data).toEqual([{ id: eventId }]);
    expect((await staff.from("reservations").select("id").eq("id", reservationId)).data).toHaveLength(1);
  });

  it("refuses the browser's own writes (a booking, a menu photo)", async () => {
    const { error } = await staff
      .from("reservations")
      .insert({ venue_id: venueId, room_id: roomId, guest_name: "Нов", phone: "071", date: "2027-09-03", start_time: "19:00", party_size: 2, server_name: "Ана" });
    expect(error).not.toBeNull();
    const upload = await staff.storage.from("menu-item-photos").upload(`${venueId}/ro-${stamp}.jpg`, new Blob([JPEG], { type: "image/jpeg" }));
    expect(upload.error).not.toBeNull();
  });

  it("refuses venue route changes with the message and changes nothing", async () => {
    const room = await createRoom(json("POST", "/api/venue/rooms", { name: "Нова сала" }), { params: {} });
    expect(room.status).toBe(403);
    expect(await room.json()).toEqual({ error: READ_ONLY });
    const res = await patchReservation(json("PATCH", `/api/venue/reservations/${reservationId}`, { status: "cancelled" }, { "x-venue-staff-name": encodeURIComponent("Ана") }), {
      params: { reservationId },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: READ_ONLY });
    expect((await admin.from("reservations").select("status").eq("id", reservationId).single()).data!.status).toBe("reserved");
  });

  // Review fixes: what a read-only venue still does past the gate (each route then runs its own checks —
  // here, without a manager login, it asks for one instead of answering "read-only").
  it("lets a room's plan open (seating \"initialize\"), a couple's new password and an event erasure through; refuses other seating changes and the account deletion", async () => {
    const roomBody = { op: "initialize", room_id: roomId };
    const init = await seating(json("POST", `/api/venue/events/${eventId}/seating`, roomBody), { params: { eventId } });
    expect((await init.json()).error).not.toBe(READ_ONLY);
    const revert = await seating(json("POST", `/api/venue/events/${eventId}/seating`, { op: "revert", room_id: roomId }), { params: { eventId } });
    expect(revert.status).toBe(403);
    expect(await revert.json()).toEqual({ error: READ_ONLY });

    const regen = await regeneratePassword(json("POST", `/api/venue/events/${eventId}/regenerate-password`, { password: "new-couple-pass-1" }), { params: { eventId } });
    expect(regen.status).toBe(403);
    expect(await regen.json()).toEqual({ error: "Потребна е најава како менаџер." });

    const erase = await eraseEvent(json("POST", "/api/venue/privacy/erase-event", { event_id: eventId, confirm: "Ро & Тест" }), { params: {} });
    expect(erase.status).toBe(403);
    expect(await erase.json()).toEqual({ error: "Потребна е најава како менаџер." });

    const del = await deleteAccount(json("POST", "/api/venue/privacy/delete-account", { confirm: "Restriction Venue" }), { params: {} });
    expect(del.status).toBe(403);
    expect(await del.json()).toEqual({ error: READ_ONLY });
    expect((await admin.from("venues").select("id").eq("id", venueId)).data).toHaveLength(1);
  });

  // T0.5: with a manager signed in, so only the read-only gate can refuse.
  it("refuses a new organizer and the shared login's switch, keeps an organizer's password reset and removal, and the manager stays signed in", async () => {
    const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Менаџер", p_password: "manager-pass-1", p_is_owner: true })).data as string;
    const { token } = await createManagerElevation(venueId, managerId, "Менаџер", true);
    const as = { "x-venue-manager-token": token };
    const base = `/api/venue/events/${eventId}/organizers`;

    const before = (await admin.from("event_co_organizers").select("id").eq("event_id", eventId)).data!.length;
    const add = await addOrganizer(json("POST", base, { full_name: "Нов Организатор", email: "nov@test.local", party: "groom", username: `rl-new-${stamp}`, password: "long-enough-78" }, as), { params: { eventId } });
    expect(add.status).toBe(403);
    expect(await add.json()).toEqual({ error: READ_ONLY });
    const shared = await sharedLogin(json("POST", `${base}/shared-login`, { retired: true }, as), { params: { eventId } });
    expect(shared.status).toBe(403);
    expect(await shared.json()).toEqual({ error: READ_ONLY });
    expect((await admin.from("event_co_organizers").select("id").eq("event_id", eventId)).data).toHaveLength(before);

    // These two reach their route: an organizer who doesn't exist is its answer, not the gate's.
    const nobody = "00000000-0000-4000-8000-000000000000";
    for (const res of [
      await resetOrganizer(json("PATCH", `${base}/${nobody}`, { password: "long-enough-79" }, as), { params: { eventId, organizerId: nobody } }),
      await removeOrganizer(json("DELETE", `${base}/${nobody}`, {}, as), { params: { eventId, organizerId: nobody } }),
    ]) {
      expect((await res.json()).error).not.toBe(READ_ONLY);
    }
    expect(await validateManagerElevation(token, venueId)).toMatchObject({ managerId });
  });

  it("keeps support tickets", async () => {
    const res = await venueSupport(json("POST", "/api/venue/support", { name: "Ана", problem: "Само за читање", description: "Плативме." }), { params: {} });
    expect(res.status).toBe(200);
  });

  it("lets the couple sign in, marks their session read-only and refuses their changes (support stays)", async () => {
    const res = await login(json("POST", "/api/couple/login", { username: `rl-${stamp}`, password: "long-enough-77" }, { "x-real-ip": `rl-${stamp}` }));
    expect(res.status).toBe(200);
    const { token } = await createCoupleSession(eventId);
    expect(await checkCoupleSession(token)).toMatchObject({ session: { eventId, venueReadOnly: true } });

    const coupleHeaders = { "x-couple-event-id": eventId, "x-couple-venue-read-only": "1" };
    const add = await coupleChecklist(json("POST", "/api/couple/checklist", { title: "Торта" }, coupleHeaders), { params: {} });
    expect(add.status).toBe(403);
    expect(await add.json()).toEqual({ error: COUPLE_READ_ONLY });
    const ticket = await coupleSupport(
      json("POST", "/api/couple/support", { name: "Ро", problem: "Не можеме да менуваме", description: "Зошто?" }, coupleHeaders),
      { params: {} },
    );
    expect(ticket.status).toBe(200);
  });

  it("other levels: the couple's session is not read-only", async () => {
    await setLevel("warning");
    const { token } = await createCoupleSession(eventId);
    expect(await checkCoupleSession(token)).toMatchObject({ session: { venueReadOnly: false } });
    await setLevel("read_only");
  });
});

// Decision 4: those weddings were paid for — the guests' side never stops.
describe.each(["read_only", "blocked"] as const)("guests of a %s venue", (level) => {
  beforeAll(() => setLevel(level));

  it("can still RSVP", async () => {
    const res = await rsvp(json("POST", `/api/invite/${slug}/rsvp`, { full_name: `Гостин ${level}`, attending: true }, { "x-real-ip": `rl-g-${level}-${stamp}` }), {
      params: { slug },
    });
    expect(res.status).toBe(200);
  });

  it("can still upload to the album", async () => {
    const ip = `203.0.113.${level === "blocked" ? 41 : 42}`;
    const started = await startPhoto(json("POST", `/api/e/${albumToken}/photos`, { bytes: JPEG.length, seconds: 5 }, { "x-real-ip": ip }), {
      params: { token: albumToken },
    });
    expect(started.status).toBe(200);
    const { path, token: uploadToken, bucket } = await started.json();
    const cookie = started.headers.get("set-cookie")?.split(";")[0];
    const { error } = await guest.storage.from(bucket).uploadToSignedUrl(path, uploadToken, new Blob([JPEG], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    expect(error).toBeNull();
    const confirmed = await confirmPhoto(
      json("POST", `/api/e/${albumToken}/photos/confirm`, { path, consent: true, uploader_name: "Гостин", width: 10, height: 10 }, { "x-real-ip": ip, ...(cookie ? { cookie } : {}) }),
      { params: { token: albumToken } },
    );
    expect(confirmed.status).toBe(200);
  });
});
