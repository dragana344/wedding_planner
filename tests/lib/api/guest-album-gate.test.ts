// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Public guest routes /api/e/<token>/… refuse with 403 and the locked message
// when the album's event lacks photo_album (and, for videos, max_video_seconds).
// Since 0151 the QR page is for photos and videos only; greetings come with
// the invitation. Listing and deleting one's own uploads (group D) is not
// gated: what a guest added stays removable after a downgrade.

const m = vi.hoisted(() => ({
  eventHasFeature: vi.fn(),
  getAlbumByToken: vi.fn(),
  createPhotoUpload: vi.fn(async () => ({ path: "p", token: "t", bucket: "b" })),
  confirmPhotoUpload: vi.fn(async () => ({ id: "ph1" })),
  createVideoUpload: vi.fn(async () => ({ path: "v", token: "t", bucket: "b" })),
  confirmAlbumVideo: vi.fn(async () => ({ id: "vid1" })),
  listOwnUploads: vi.fn(async () => [{ id: "ph1", kind: "photo", url: "https://storage.test/ph1", createdAt: "2027-01-01T20:00:00Z" }]),
  deleteOwnUpload: vi.fn(async () => true),
  maxVideo: { enabled: true, limit: 30 as number | null },
}));
vi.mock("@/lib/entitlements/server", () => ({
  eventHasFeature: m.eventHasFeature,
  getEventFeatures: vi.fn(async () => ({ max_video_seconds: m.maxVideo })),
}));
vi.mock("@/lib/media/album", () => ({ getAlbumByToken: m.getAlbumByToken }));
vi.mock("@/lib/media/photos", () => ({
  createPhotoUpload: m.createPhotoUpload,
  confirmPhotoUpload: m.confirmPhotoUpload,
  listOwnUploads: m.listOwnUploads,
  deleteOwnUpload: m.deleteOwnUpload,
}));
vi.mock("@/lib/media/videos", () => ({ createVideoUpload: m.createVideoUpload, confirmAlbumVideo: m.confirmAlbumVideo }));
vi.mock("@/lib/security/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ ok: true })),
  clientIp: () => "1.2.3.4",
  rateLimitedResponse: vi.fn(),
}));

import { POST as photos } from "@/app/api/e/[token]/photos/route";
import { POST as confirm } from "@/app/api/e/[token]/photos/confirm/route";
import { POST as video } from "@/app/api/e/[token]/videos/route";
import { POST as videoConfirm } from "@/app/api/e/[token]/videos/confirm/route";
import { GET as mine } from "@/app/api/e/[token]/mine/route";
import { DELETE as deleteMine } from "@/app/api/e/[token]/mine/[id]/route";
import { ALBUM_DEVICE_COOKIE, issueDeviceCookie, readDeviceCookie, uploaderDeviceHash } from "@/lib/media/device";

const TOKEN = "a".repeat(24);
const LOCKED = "Оваа функција не е вклучена во вашиот пакет.";

function post(path: string, body: unknown) {
  return new NextRequest(`http://localhost/api/e/${TOKEN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
const ctx = { params: { token: TOKEN } };

const cases = [
  { name: "photo upload", route: photos, path: "/photos", body: { bytes: 100 }, feature: "photo_album", impl: m.createPhotoUpload },
  { name: "photo confirm", route: confirm, path: "/photos/confirm", body: { path: "pending/x", consent: true }, feature: "photo_album", impl: m.confirmPhotoUpload },
  { name: "video upload", route: video, path: "/videos", body: { bytes: 100, seconds: 10 }, feature: "photo_album", impl: m.createVideoUpload },
  { name: "video upload", route: video, path: "/videos", body: { bytes: 100, seconds: 10 }, feature: "max_video_seconds", impl: m.createVideoUpload },
  { name: "video confirm", route: videoConfirm, path: "/videos/confirm", body: { path: "pending/x", consent: true }, feature: "photo_album", impl: m.confirmAlbumVideo },
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  m.getAlbumByToken.mockResolvedValue({ eventId: "e1", coupleNames: "A & B", eventDate: "2027-01-01", venueName: "V" });
  m.maxVideo = { enabled: true, limit: 30 };
});

describe("guest album routes respect the event's package", () => {
  for (const c of cases) {
    it(`${c.name}: 403 with the locked message when ${c.feature} is off`, async () => {
      m.eventHasFeature.mockImplementation(async (_e: string, key: string) => key !== c.feature);
      const res = await c.route(post(c.path, c.body), ctx);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: LOCKED });
      expect(m.eventHasFeature).toHaveBeenCalledWith("e1", c.feature);
      expect(c.impl).not.toHaveBeenCalled();
    });

    it(`${c.name}: runs when ${c.feature} is on`, async () => {
      m.eventHasFeature.mockResolvedValue(true);
      const res = await c.route(post(c.path, c.body), ctx);
      expect(res.status).toBe(200);
      expect(c.impl).toHaveBeenCalled();
    });
  }

  it("a package with a 0-second video limit takes no videos", async () => {
    m.eventHasFeature.mockResolvedValue(true);
    m.maxVideo = { enabled: true, limit: 0 };
    const res = await video(post("/videos", { bytes: 100, seconds: 5 }), ctx);
    expect(res.status).toBe(403);
    expect(m.createVideoUpload).not.toHaveBeenCalled();
  });

  it("refuses a video longer than the package's limit, and allows any length with no limit", async () => {
    m.eventHasFeature.mockResolvedValue(true);
    const tooLong = await video(post("/videos", { bytes: 100, seconds: 31 }), ctx);
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({ error: "Видеото е подолго од 30 секунди." });
    expect(m.createVideoUpload).not.toHaveBeenCalled();

    m.maxVideo = { enabled: true, limit: null };
    expect((await video(post("/videos", { bytes: 100, seconds: 600 }), ctx)).status).toBe(200);
  });

  it("an unknown token is still 404 (no feature lookup)", async () => {
    m.getAlbumByToken.mockResolvedValue(null);
    const res = await photos(post("/photos", { bytes: 1 }), ctx);
    expect(res.status).toBe(404);
    expect(m.eventHasFeature).not.toHaveBeenCalled();
  });

  it("a failed feature read fails closed with the route's generic error", async () => {
    m.eventHasFeature.mockRejectedValue(new Error("db down"));
    const res = await photos(post("/photos", { bytes: 1 }), ctx);
    expect(res.status).toBe(400);
    expect(m.createPhotoUpload).not.toHaveBeenCalled();
  });

  it("a failed feature read fails closed for uploads only: own uploads stay listable", async () => {
    m.eventHasFeature.mockRejectedValue(new Error("db down"));
    const cookie = issueDeviceCookie();
    const res = await mine(new NextRequest(`http://localhost/api/e/${TOKEN}/mine`, { headers: { cookie: `${ALBUM_DEVICE_COOKIE}=${cookie}` } }), ctx);
    expect(res.status).toBe(200);
  });
});

describe("\"Вашите прикачени\" needs no package feature, only the device's cookie", () => {
  const ID = "11111111-1111-4111-8111-111111111111";
  const withCookie = (cookie: string | null, method = "GET", path = "/mine") =>
    new NextRequest(`http://localhost/api/e/${TOKEN}${path}`, { method, headers: cookie ? { cookie: `${ALBUM_DEVICE_COOKIE}=${cookie}` } : {} });

  beforeEach(() => m.eventHasFeature.mockResolvedValue(false));

  it("lists with every feature off, asking only for this device's rows of this event", async () => {
    const cookie = issueDeviceCookie();
    const res = await mine(withCookie(cookie), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [{ id: "ph1", kind: "photo", url: "https://storage.test/ph1", createdAt: "2027-01-01T20:00:00Z" }], hasMore: false });
    expect(m.listOwnUploads).toHaveBeenCalledWith("e1", uploaderDeviceHash("e1", readDeviceCookie(cookie)!), { limit: 61, before: undefined });
    expect(m.eventHasFeature).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("a device without a (valid) cookie gets an empty list and NO cookie (that comes with its first upload), without a database read", async () => {
    for (const cookie of [null, "made.up", `${"a".repeat(22)}.${"0".repeat(64)}`]) {
      const res = await mine(withCookie(cookie), ctx);
      expect(await res.json()).toEqual({ items: [], hasMore: false });
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    expect(m.listOwnUploads).not.toHaveBeenCalled();
  });

  it("deletes through the device's hash, and answers 404 when nothing of this device matched", async () => {
    const cookie = issueDeviceCookie();
    const hash = uploaderDeviceHash("e1", readDeviceCookie(cookie)!);
    const ok = await deleteMine(withCookie(cookie, "DELETE", `/mine/${ID}`), { params: { token: TOKEN, id: ID } });
    expect(ok.status).toBe(200);
    expect(m.deleteOwnUpload).toHaveBeenCalledWith("e1", hash, ID);

    m.deleteOwnUpload.mockResolvedValueOnce(false);
    const missing = await deleteMine(withCookie(cookie, "DELETE", `/mine/${ID}`), { params: { token: TOKEN, id: ID } });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Ова веќе не е во албумот." });
  });

  it("never reaches the delete without a valid cookie", async () => {
    m.deleteOwnUpload.mockClear();
    for (const cookie of [null, "made.up"]) {
      const res = await deleteMine(withCookie(cookie, "DELETE", `/mine/${ID}`), { params: { token: TOKEN, id: ID } });
      expect(res.status).toBe(404);
    }
    expect(m.deleteOwnUpload).not.toHaveBeenCalled();
  });

  it("an upload is recorded under the confirming device's per-event hash", async () => {
    m.eventHasFeature.mockResolvedValue(true);
    const cookie = issueDeviceCookie();
    const req = new NextRequest(`http://localhost/api/e/${TOKEN}/photos/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${ALBUM_DEVICE_COOKIE}=${cookie}` },
      body: JSON.stringify({ path: "pending/x", consent: true }),
    });
    expect((await confirm(req, ctx)).status).toBe(200);
    expect(m.confirmPhotoUpload).toHaveBeenCalledWith("e1", expect.objectContaining({ uploaderDevice: uploaderDeviceHash("e1", readDeviceCookie(cookie)!) }));
  });
});
