// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "crypto";
import { POST as startPhoto } from "@/app/api/e/[token]/photos/route";
import { POST as confirmPhoto } from "@/app/api/e/[token]/photos/confirm/route";
import { POST as startVideo } from "@/app/api/e/[token]/videos/route";
import { POST as confirmVideo } from "@/app/api/e/[token]/videos/confirm/route";
import { GET as listMine } from "@/app/api/e/[token]/mine/route";
import { DELETE as deleteMine } from "@/app/api/e/[token]/mine/[id]/route";
import { getOrCreateAlbumToken, getStorageUsage } from "@/lib/media/album";
import { checkAlbumUploadLimits } from "@/lib/media/guest-api";
import { ALBUM_DEVICE_COOKIE, issueDeviceCookie, readDeviceCookie, uploaderDeviceHash } from "@/lib/media/device";
import { setPhotoHidden, deletePhoto } from "@/lib/media/photos";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";

// Session 4 (C1) / 0151: the guests' QR page talks only to these routes —
// photos and videos for the shared album (greetings moved to the invitation).
// No login: the album token is the credential, so unknown tokens are 404.
// Group D (0200): uploads are limited per device (the album_device cookie) and
// linked to it, so a guest can list and delete their own — and nobody else's.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const guest = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
let venueId: string;
let eventId: string;
let token: string;
let otherEventId: string;
let otherToken: string;

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0]);
// An MP4's first box: size, "ftyp", brand "isom".
const MP4 = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31]);

type Handler<P> = (req: NextRequest, ctx: { params: P }) => Promise<Response>;

function request(method: string, path: string, opts: { body?: unknown; ip?: string; device?: string | null } = {}) {
  const headers: Record<string, string> = { "x-real-ip": opts.ip ?? "203.0.113.7" };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.device) headers.cookie = `${ALBUM_DEVICE_COOKIE}=${opts.device}`;
  return new NextRequest(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
}

/** POST to an upload route; `device` is the album_device cookie's value (none = a guest's very first request). */
function call(handler: Handler<{ token: string }>, albumToken: string, body: unknown, ip = "203.0.113.7", device: string | null = null) {
  return handler(request("POST", `/api/e/${albumToken}`, { body, ip, device }), { params: { token: albumToken } });
}

const mine = (albumToken: string, device: string | null, query = "") =>
  listMine(request("GET", `/api/e/${albumToken}/mine${query}`, { device }), { params: { token: albumToken } });

const removeMine = (albumToken: string, device: string | null, id: string) =>
  deleteMine(request("DELETE", `/api/e/${albumToken}/mine/${id}`, { device }), { params: { token: albumToken, id } });

/** A whole upload from one device: start, PUT to storage, confirm. Returns the new row's id. */
async function upload(kind: "photo" | "video", device: string | null, albumToken = token, name = "Гостин"): Promise<string> {
  const [start, confirm, bytes, type] = kind === "photo" ? ([startPhoto, confirmPhoto, JPEG, "image/jpeg"] as const) : ([startVideo, confirmVideo, MP4, "video/mp4"] as const);
  const started = await call(start, albumToken, { bytes: bytes.length, seconds: 5 }, undefined, device);
  expect(started.status).toBe(200);
  const { path, token: uploadToken, bucket } = await started.json();
  const { error } = await guest.storage.from(bucket).uploadToSignedUrl(path, uploadToken, new Blob([bytes], { type }), { contentType: type });
  expect(error).toBeNull();
  const confirmed = await call(confirm, albumToken, { path, consent: true, uploader_name: name, width: 10, height: 10 }, undefined, device);
  expect(confirmed.status).toBe(200);
  return (await confirmed.json()).id;
}

async function stored(path: string): Promise<boolean> {
  const folder = path.slice(0, path.lastIndexOf("/"));
  const name = path.slice(path.lastIndexOf("/") + 1);
  const { data } = await admin.storage.from("event-media").list(folder, { search: name });
  return (data ?? []).some((f) => f.name === name);
}

beforeAll(async () => {
  const { data: venue } = await admin.from("venues").insert({ name: "Guest Routes Venue" }).select("id").single();
  venueId = venue!.id;
  const { data: event } = await admin.from("events").insert({ venue_id: venueId, couple_names: "Routes", event_date: "2027-10-01" }).select("id").single();
  eventId = event!.id;
  token = await getOrCreateAlbumToken(eventId);
  const { data: other } = await admin.from("events").insert({ venue_id: venueId, couple_names: "Other Routes", event_date: "2027-10-02" }).select("id").single();
  otherEventId = other!.id;
  otherToken = await getOrCreateAlbumToken(otherEventId);
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
  await drainStorageCleanupQueue();
});

describe("guest album routes", () => {
  it("answer 404 for an unknown album", async () => {
    const unknown = "u".repeat(24);
    for (const [handler, body] of [
      [startPhoto, { bytes: 10 }],
      [confirmPhoto, { path: "pending/x/y", consent: true }],
      [startVideo, { bytes: 10 }],
      [confirmVideo, { path: "pending/x/y", consent: true }],
    ] as const) {
      const res = await call(handler, unknown, body);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Албумот не постои." });
    }
    for (const res of [await mine(unknown, issueDeviceCookie()), await removeMine(unknown, issueDeviceCookie(), randomUUID())]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Албумот не постои." });
      // No album, no cookie.
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });

  it("uploads a photo end to end", async () => {
    const start = await call(startPhoto, token, { bytes: JPEG.length });
    expect(start.status).toBe(200);
    const { path, token: uploadToken, bucket } = await start.json();
    const { error } = await guest.storage.from(bucket).uploadToSignedUrl(path, uploadToken, new Blob([JPEG], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    expect(error).toBeNull();

    const confirm = await call(confirmPhoto, token, { path, consent: true, uploader_name: "Вујко", width: 10, height: 10 });
    expect(confirm.status).toBe(200);
    const { id } = await confirm.json();
    const { data: row } = await admin.from("event_photos").select("event_id, uploader_name").eq("id", id).single();
    expect(row).toEqual({ event_id: eventId, uploader_name: "Вујко" });
  });

  it("needs the guest's consent to add a photo", async () => {
    for (const body of [{ path: `pending/${eventId}/${randomUUID()}` }, { path: `pending/${eventId}/${randomUUID()}`, consent: false }]) {
      const res = await call(confirmPhoto, token, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Потребна е согласност за прикажување во албумот." });
    }
  });

  it("refuses a photo over 15 MB before any upload", async () => {
    const res = await call(startPhoto, token, { bytes: 15 * 1024 * 1024 + 1 });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/преголема/);
  });

  it("uploads a video end to end: it joins the album and counts as video space", async () => {
    const before = await getStorageUsage(eventId);
    const start = await call(startVideo, token, { bytes: MP4.length, seconds: 12 });
    expect(start.status).toBe(200);
    const { path, token: uploadToken, bucket } = await start.json();
    const { error } = await guest.storage.from(bucket).uploadToSignedUrl(path, uploadToken, new Blob([MP4], { type: "video/mp4" }), { contentType: "video/mp4" });
    expect(error).toBeNull();

    const confirm = await call(confirmVideo, token, { path, consent: true, uploader_name: "Тетка" });
    expect(confirm.status).toBe(200);
    const { id } = await confirm.json();
    const { data: row } = await admin.from("event_photos").select("event_id, uploader_name, mime, storage_path").eq("id", id).single();
    expect(row).toMatchObject({ event_id: eventId, uploader_name: "Тетка", mime: "video/mp4" });
    expect(row!.storage_path).toMatch(new RegExp(`^${eventId}/videos/.+\\.mp4$`));

    const after = await getStorageUsage(eventId);
    expect(after.videoBytes - before.videoBytes).toBe(MP4.length);
    expect(after.photoBytes).toBe(before.photoBytes);
  });

  it("refuses a video longer than the package's limit (30 s on the default plan)", async () => {
    const res = await call(startVideo, token, { bytes: 1000, seconds: 31 }, "198.51.102.9");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Видеото е подолго од 30 секунди." });
  });

  it("needs the guest's consent to add a video", async () => {
    const res = await call(confirmVideo, token, { path: `pending/${eventId}/${randomUUID()}` });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Потребна е согласност за прикажување во албумот." });
  });

  // The counting itself is covered without a database in
  // tests/lib/api/album-upload-limits.test.ts; here the first 29 starts of the
  // hour are counted through the same function the routes use, so only the
  // 30th and 31st go through the whole route (and Storage).
  const countStarts = async (n: number, who: Parameters<typeof checkAlbumUploadLimits>[1]) => {
    const results = await Promise.all(Array.from({ length: n }, () => checkAlbumUploadLimits("video", who)));
    expect(results.every((r) => r === null)).toBe(true);
  };

  it("limits videos to 30 an hour per DEVICE, with a calm message; another phone on the same Wi-Fi is not affected", async () => {
    const ip = `198.51.101.${Math.floor(Math.random() * 250)}`;
    const phone = issueDeviceCookie();
    await countStarts(29, { token, eventId, device: { id: readDeviceCookie(phone)!, fresh: false }, ip });
    expect((await call(startVideo, token, { bytes: 1000 }, ip, phone)).status).toBe(200); // the 30th

    const refused = await call(startVideo, token, { bytes: 1000 }, ip, phone);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "Прикачивте многу видеа — обидете се повторно за неколку минути." });

    expect((await call(startVideo, token, { bytes: 1000 }, ip, issueDeviceCookie())).status).toBe(200);
    // The limited phone can still add photos, and its videos in another album.
    expect((await call(startPhoto, token, { bytes: 1000 }, ip, phone)).status).toBe(200);
    expect((await call(startVideo, otherToken, { bytes: 1000 }, ip, phone)).status).toBe(200);
  });

  it("counts requests without a valid cookie per IP, and hands each one a cookie", async () => {
    const ip = `198.51.103.${Math.floor(Math.random() * 250)}`;
    await countStarts(29, { token: otherToken, eventId: otherEventId, device: { id: "minted-by-the-server", fresh: true }, ip });

    // No cookie, then a forged one (which counts as none): the 30th and the 31st from this address.
    const last = await call(startVideo, otherToken, { bytes: 1000 }, ip, null);
    const over = await call(startVideo, otherToken, { bytes: 1000 }, ip, `${"x".repeat(22)}.${"0".repeat(64)}`);
    expect([last.status, over.status]).toEqual([200, 429]);
    for (const res of [last, over]) expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${ALBUM_DEVICE_COOKIE}=`));
    // With the cookie it was just given, the same guest is counted on their own.
    const header = last.headers.get("set-cookie")!;
    const cookie = header.slice(ALBUM_DEVICE_COOKIE.length + 1, header.indexOf(";"));
    expect((await call(startVideo, otherToken, { bytes: 1000 }, ip, cookie)).status).toBe(200);
  });
});

describe("confirming the same upload twice (the first answer was lost)", () => {
  async function started(kind: "photo" | "video", phone: string) {
    const [start, bytes, type] = kind === "photo" ? ([startPhoto, JPEG, "image/jpeg"] as const) : ([startVideo, MP4, "video/mp4"] as const);
    const res = await call(start, token, { bytes: bytes.length, seconds: 5 }, undefined, phone);
    const { path, token: uploadToken, bucket } = await res.json();
    const { error } = await guest.storage.from(bucket).uploadToSignedUrl(path, uploadToken, new Blob([bytes], { type }), { contentType: type });
    expect(error).toBeNull();
    return path as string;
  }
  const rows = async () => (await admin.from("event_photos").select("id", { count: "exact", head: true }).eq("event_id", eventId)).count!;

  it.each([
    ["photo", confirmPhoto],
    ["video", confirmVideo],
  ] as const)("%s: answers with the same id and adds nothing — no second row, no second file, no upload counted", async (kind, confirm) => {
    const phone = issueDeviceCookie();
    const path = await started(kind, phone);
    const body = { path, consent: true, uploader_name: "Двапати", width: 10, height: 10 };
    const before = await rows();
    const usageBefore = await getStorageUsage(eventId);

    const first = await call(confirm, token, body, undefined, phone);
    expect(first.status).toBe(200);
    const { id } = await first.json();
    // The row carries the pending upload's own id: that is what a second confirm finds.
    expect(path.endsWith(`/${id}`)).toBe(true);
    const usageAfter = await getStorageUsage(eventId);

    const second = await call(confirm, token, body, undefined, phone);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ id });
    expect(await rows()).toBe(before + 1);
    expect(await getStorageUsage(eventId)).toEqual(usageAfter);
    expect(usageAfter.photoBytes + usageAfter.videoBytes).toBeGreaterThan(usageBefore.photoBytes + usageBefore.videoBytes);
    const list = (await (await mine(token, phone)).json()) as { items: { id: string }[] };
    expect(list.items.map((i) => i.id)).toEqual([id]);
  });

  it("two confirms at the same moment add it once", async () => {
    const phone = issueDeviceCookie();
    const path = await started("photo", phone);
    const before = await rows();
    const body = { path, consent: true, width: 10, height: 10 };
    const results = await Promise.all([call(confirmPhoto, token, body, undefined, phone), call(confirmPhoto, token, body, undefined, phone)]);
    // The slower one may be told to try again (the row was not there yet) — never a second row.
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(await rows()).toBe(before + 1);
    expect((await call(confirmPhoto, token, body, undefined, phone)).status).toBe(200);
    expect(await rows()).toBe(before + 1);
  });

  it("still refuses a path that was never uploaded, another album's upload, and one the guest deleted since", async () => {
    const phone = issueDeviceCookie();
    const never = `pending/${eventId}/11111111-1111-4111-8111-111111111111`;
    expect((await call(confirmPhoto, token, { path: never, consent: true }, undefined, phone)).status).toBe(400);
    expect((await call(confirmVideo, token, { path: never, consent: true }, undefined, phone)).status).toBe(400);

    const path = await started("photo", phone);
    const body = { path, consent: true, width: 10, height: 10 };
    // Through another album's link the path is not that event's.
    expect((await call(confirmPhoto, otherToken, body, undefined, phone)).status).toBe(400);
    const { id } = await (await call(confirmPhoto, token, body, undefined, phone)).json();
    expect((await removeMine(token, phone, id)).status).toBe(200);
    // Deleted by the guest: a late repeat of the confirm does not bring it back.
    expect((await call(confirmPhoto, token, body, undefined, phone)).status).toBe(400);
    expect((await admin.from("event_photos").select("id").eq("id", id)).data).toEqual([]);
  });
});

describe("the device cookie", () => {
  it("is not set by opening the album: GET mine without a cookie answers an empty list and no Set-Cookie", async () => {
    const first = await mine(token, null);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ items: [], hasMore: false });
    expect(first.headers.get("set-cookie")).toBeNull();
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    // Nor by a delete, a confirm, or a forged cookie.
    expect((await removeMine(token, null, "11111111-1111-4111-8111-111111111111")).headers.get("set-cookie")).toBeNull();
    expect((await call(confirmPhoto, token, { path: "pending/x", consent: true })).headers.get("set-cookie")).toBeNull();
    expect((await mine(token, `${"x".repeat(22)}.${"0".repeat(64)}`)).headers.get("set-cookie")).toBeNull();
  });

  it("is set by the first upload start, and not again once the browser sends it back", async () => {
    for (const [start, body] of [[startPhoto, { bytes: JPEG.length }], [startVideo, { bytes: MP4.length, seconds: 5 }]] as const) {
      const first = await call(start, token, body);
      expect(first.status).toBe(200);
      const header = first.headers.get("set-cookie")!;
      expect(header).toMatch(/; Path=\/api\/e; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax$/);
      const value = header.slice(ALBUM_DEVICE_COOKIE.length + 1, header.indexOf(";"));
      expect(readDeviceCookie(value)).not.toBeNull();

      const again = await call(start, token, body, undefined, value);
      expect(again.status).toBe(200);
      expect(again.headers.get("set-cookie")).toBeNull();
    }
  });

  it("a brand-new phone: the first start hands out the cookie, and what is confirmed with it shows up under mine", async () => {
    const started = await call(startPhoto, token, { bytes: JPEG.length });
    const header = started.headers.get("set-cookie")!;
    const phone = header.slice(ALBUM_DEVICE_COOKIE.length + 1, header.indexOf(";"));
    const { path, token: uploadToken, bucket } = await started.json();
    await guest.storage.from(bucket).uploadToSignedUrl(path, uploadToken, new Blob([JPEG], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    const confirmed = await call(confirmPhoto, token, { path, consent: true, width: 10, height: 10 }, undefined, phone);
    expect(confirmed.status).toBe(200);
    const { id } = await confirmed.json();
    const list = (await (await mine(token, phone)).json()) as { items: { id: string }[] };
    expect(list.items.map((i) => i.id)).toEqual([id]);
  });

  it("links an upload to the device by a per-event hash, never the id itself", async () => {
    const phone = issueDeviceCookie();
    const deviceId = readDeviceCookie(phone)!;
    const id = await upload("photo", phone);
    const { data: row } = await admin.from("event_photos").select("*").eq("id", id).single();
    expect(row!.uploader_device).toBe(uploaderDeviceHash(eventId, deviceId));
    expect(row!.uploader_device).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(deviceId);
    expect(row!.uploader_device).not.toBe(uploaderDeviceHash(otherEventId, deviceId));
  });
});

describe("\"Вашите прикачени\": GET /api/e/<token>/mine, DELETE /api/e/<token>/mine/<id>", () => {
  const ana = issueDeviceCookie();
  const bojan = issueDeviceCookie();
  let anaPhoto: string;
  let anaVideo: string;
  let bojanPhoto: string;
  const ids = async (res: Response) => ((await res.json()) as { items: { id: string }[] }).items.map((i) => i.id);

  beforeAll(async () => {
    anaPhoto = await upload("photo", ana, token, "Ана");
    anaVideo = await upload("video", ana, token, "Ана");
    bojanPhoto = await upload("photo", bojan, token, "Бојан");
  }, 60_000);

  it("lists only this device's uploads, newest first, as thumbnails with signed links and nothing else", async () => {
    const res = await mine(token, ana);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Record<string, unknown>[]; hasMore: boolean };
    expect(body.hasMore).toBe(false);
    expect(body.items.map((i) => [i.id, i.kind])).toEqual([[anaVideo, "video"], [anaPhoto, "photo"]]);
    for (const item of body.items) {
      // No names, no moderation state, no storage paths or device hashes.
      expect(Object.keys(item).sort()).toEqual(["createdAt", "id", "kind", "url"]);
      expect(String(item.url)).toContain("/storage/v1/object/sign/event-media/");
    }
    expect(await ids(await mine(token, bojan))).toEqual([bojanPhoto]);
  });

  it("shows nothing to a device that uploaded nothing, to no cookie and to a forged cookie", async () => {
    for (const device of [issueDeviceCookie(), null, `${readDeviceCookie(ana)}.${"0".repeat(64)}`, readDeviceCookie(ana)]) {
      const res = await mine(token, device);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ items: [], hasMore: false });
    }
  });

  it("the same device sees nothing of this album through another album's link", async () => {
    expect(await ids(await mine(otherToken, ana))).toEqual([]);
    const there = await upload("photo", ana, otherToken, "Ана");
    expect(await ids(await mine(otherToken, ana))).toEqual([there]);
    expect(await ids(await mine(token, ana))).toEqual([anaVideo, anaPhoto]);
  });

  it("pages with ?before=", async () => {
    const { data: row } = await admin.from("event_photos").select("created_at").eq("id", anaVideo).single();
    expect(await ids(await mine(token, ana, `?before=${encodeURIComponent(row!.created_at)}`))).toEqual([anaPhoto]);
    expect(await ids(await mine(token, ana, "?before=not-a-date"))).toEqual([anaVideo, anaPhoto]);
  });

  it("a photo the couple hid is listed like any other: the guest isn't told", async () => {
    await setPhotoHidden(eventId, anaPhoto, true);
    const body = (await (await mine(token, ana)).json()) as { items: Record<string, unknown>[] };
    expect(body.items.map((i) => i.id)).toEqual([anaVideo, anaPhoto]);
    expect(JSON.stringify(body)).not.toMatch(/hidden/i);
    await setPhotoHidden(eventId, anaPhoto, false);
  });

  it("refuses to delete another device's upload, or one's own through another album's link", async () => {
    const through = [
      await removeMine(token, bojan, anaPhoto), // another guest
      await removeMine(token, null, anaPhoto), // no cookie
      await removeMine(token, `${readDeviceCookie(ana)}.${"0".repeat(64)}`, anaPhoto), // forged cookie
      await removeMine(otherToken, ana, anaPhoto), // the right device, the wrong album
      await removeMine(token, issueDeviceCookie(), bojanPhoto),
    ];
    for (const res of through) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Ова веќе не е во албумот." });
    }
    const { data: rows } = await admin.from("event_photos").select("id").in("id", [anaPhoto, anaVideo, bojanPhoto]);
    expect(rows).toHaveLength(3);
  });

  it("answers 400 for an id that is not one", async () => {
    expect((await removeMine(token, ana, "not-an-id")).status).toBe(400);
  });

  it("deletes one's own upload: the row and its file go, the rest stay", async () => {
    const { data: before } = await admin.from("event_photos").select("storage_path").eq("id", anaVideo).single();
    expect(await stored(before!.storage_path)).toBe(true);

    const res = await removeMine(token, ana, anaVideo);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await admin.from("event_photos").select("id").eq("id", anaVideo)).data).toEqual([]);
    // The same cleanup as the couple's delete: the file follows its row at once.
    expect(await stored(before!.storage_path)).toBe(false);
    expect(await ids(await mine(token, ana))).toEqual([anaPhoto]);
    expect(await ids(await mine(token, bojan))).toEqual([bojanPhoto]);

    // Deleting it again: already gone.
    expect((await removeMine(token, ana, anaVideo)).status).toBe(404);
  });

  it("an upload the couple deleted just disappears from the guest's list", async () => {
    await deletePhoto(eventId, bojanPhoto);
    expect(await ids(await mine(token, bojan))).toEqual([]);
    expect((await removeMine(token, bojan, bojanPhoto)).status).toBe(404);
  });

  it("still lists and deletes when the package no longer includes the album", async () => {
    const { error } = await admin.from("event_feature_overrides").insert({ event_id: eventId, feature_key: "photo_album", enabled: false });
    expect(error).toBeNull();
    try {
      expect((await call(startPhoto, token, { bytes: 10 }, undefined, ana)).status).toBe(403);
      expect(await ids(await mine(token, ana))).toEqual([anaPhoto]);
      expect((await removeMine(token, ana, anaPhoto)).status).toBe(200);
    } finally {
      await admin.from("event_feature_overrides").delete().eq("event_id", eventId).eq("feature_key", "photo_album");
    }
  });
});
