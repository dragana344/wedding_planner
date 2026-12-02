// @vitest-environment node
import { describe, it, expect } from "vitest";
import { ALBUM_LIMIT_MESSAGES, ALBUM_RATE_LIMITS, albumUploadLimits, checkAlbumUploadLimits } from "@/lib/media/guest-api";
import type { RateLimitStore } from "@/lib/security/rate-limit";

// Decision 1a: album uploads are counted per DEVICE (the album_device cookie),
// not per IP — a hall full of guests shares the venue's one address. A request
// without a valid cookie is counted on its IP; a high per-IP ceiling and the
// per-event cap stay behind it, because a script can mint cookies.

function memoryStore(): RateLimitStore & { hits: Map<string, number> } {
  const hits = new Map<string, number>();
  const store: RateLimitStore = async (key) => {
    const next = (hits.get(key) ?? 0) + 1;
    hits.set(key, next);
    return next;
  };
  return Object.assign(store, { hits });
}

const TOKEN = "t".repeat(24);
const device = (id: string, fresh = false) => ({ id, fresh });
const who = (over: Partial<Parameters<typeof albumUploadLimits>[1]> = {}) => ({
  token: TOKEN, eventId: "event-1", device: device("device-a"), ip: "203.0.113.7", ...over,
});

describe("the numbers (agreed with the client)", () => {
  it("videos: 30 per device, 150 per IP, 300 per event — each per hour", () => {
    expect(ALBUM_RATE_LIMITS.videoUpload).toMatchObject({ limit: 30, windowSeconds: 3600 });
    expect(ALBUM_RATE_LIMITS.videoUploadPerIp).toMatchObject({ limit: 150, windowSeconds: 3600 });
    expect(ALBUM_RATE_LIMITS.videoUploadPerEvent).toMatchObject({ limit: 300, windowSeconds: 3600 });
    // The IP ceiling only means something below the event's cap.
    expect(ALBUM_RATE_LIMITS.videoUploadPerIp.limit).toBeLessThan(ALBUM_RATE_LIMITS.videoUploadPerEvent.limit);
    expect(ALBUM_RATE_LIMITS.videoUpload.limit).toBeLessThan(ALBUM_RATE_LIMITS.videoUploadPerIp.limit);
  });

  it("photos: 120 per device, 3000 per IP, 3000 per event — each per hour", () => {
    expect(ALBUM_RATE_LIMITS.upload).toMatchObject({ limit: 120, windowSeconds: 3600 });
    expect(ALBUM_RATE_LIMITS.uploadPerIp).toMatchObject({ limit: 3000, windowSeconds: 3600 });
    expect(ALBUM_RATE_LIMITS.uploadPerEvent).toMatchObject({ limit: 3000, windowSeconds: 3600 });
  });

  it("a greeting's video keeps its own budget of 5 per IP (decision 5d: greetings unchanged)", () => {
    expect(ALBUM_RATE_LIMITS.greetingVideo).toMatchObject({ limit: 5, windowSeconds: 3600 });
    expect(ALBUM_RATE_LIMITS.greetingVideo.bucket).not.toBe(ALBUM_RATE_LIMITS.videoUpload.bucket);
  });

  it("every budget has its own bucket and none fails closed (a wedding must not stop on a limiter hiccup)", () => {
    const rules = Object.values(ALBUM_RATE_LIMITS);
    expect(new Set(rules.map((r) => r.bucket)).size).toBe(rules.length);
    expect(rules.every((r) => r.failClosed === false)).toBe(true);
  });
});

describe("albumUploadLimits: what one upload start is counted against", () => {
  it("a known device: its own budget keyed by album + device id, then the IP ceiling, then the event", () => {
    expect(albumUploadLimits("video", who())).toEqual([
      [ALBUM_RATE_LIMITS.videoUpload, `${TOKEN}:device:device-a`],
      [ALBUM_RATE_LIMITS.videoUploadPerIp, `${TOKEN}:203.0.113.7`],
      [ALBUM_RATE_LIMITS.videoUploadPerEvent, "event-1"],
    ]);
    expect(albumUploadLimits("photo", who())).toEqual([
      [ALBUM_RATE_LIMITS.upload, `${TOKEN}:device:device-a`],
      [ALBUM_RATE_LIMITS.uploadPerIp, `${TOKEN}:203.0.113.7`],
      [ALBUM_RATE_LIMITS.uploadPerEvent, "event-1"],
    ]);
  });

  it("no valid cookie (a fresh device): the per-device budget is keyed by the IP instead", () => {
    const [perDevice, perIp] = albumUploadLimits("video", who({ device: device("just-minted", true) }));
    expect(perDevice).toEqual([ALBUM_RATE_LIMITS.videoUpload, `${TOKEN}:203.0.113.7`]);
    expect(perIp).toEqual([ALBUM_RATE_LIMITS.videoUploadPerIp, `${TOKEN}:203.0.113.7`]);
  });

  it("the same device in another album has a separate budget", () => {
    const here = albumUploadLimits("video", who())[0][1];
    const there = albumUploadLimits("video", who({ token: "u".repeat(24), eventId: "event-2" }))[0][1];
    expect(here).not.toBe(there);
  });
});

describe("checkAlbumUploadLimits", () => {
  const starts = async (kind: "photo" | "video", n: number, over: Parameters<typeof who>[0], store: RateLimitStore) => {
    const statuses: (number | null)[] = [];
    for (let i = 0; i < n; i++) statuses.push((await checkAlbumUploadLimits(kind, who(over), store))?.status ?? null);
    return statuses;
  };

  it("lets a device start 30 videos an hour, then answers 429 with the calm message — while others on the same IP carry on", async () => {
    const store = memoryStore();
    const first = await starts("video", 31, {}, store);
    expect(first.slice(0, 30).every((s) => s === null)).toBe(true);
    expect(first[30]).toBe(429);

    const refused = (await checkAlbumUploadLimits("video", who(), store))!;
    expect(await refused.json()).toEqual({ error: "Прикачивте многу видеа — обидете се повторно за неколку минути." });
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);

    // Same hall Wi-Fi, another phone: not affected.
    expect(await starts("video", 30, { device: device("device-b") }, store)).toEqual(Array(30).fill(null));
    // Photos have their own budget on the limited phone.
    expect(await checkAlbumUploadLimits("photo", who(), store)).toBeNull();
  });

  it("a device over its own budget does not use up the hall's or the event's", async () => {
    const store = memoryStore();
    await starts("video", 40, {}, store);
    const total = (bucket: string) => Array.from(store.hits).filter(([key]) => key.startsWith(`${bucket}:`)).reduce((n, [, v]) => n + v, 0);
    expect(total(ALBUM_RATE_LIMITS.videoUpload.bucket)).toBe(40);
    expect(total(ALBUM_RATE_LIMITS.videoUploadPerIp.bucket)).toBe(30);
    expect(total(ALBUM_RATE_LIMITS.videoUploadPerEvent.bucket)).toBe(30);
  });

  it("requests without a cookie share one per-IP budget, however many ids the server mints for them", async () => {
    const store = memoryStore();
    const statuses: (number | null)[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await checkAlbumUploadLimits("video", who({ device: device(`minted-${i}`, true) }), store))?.status ?? null);
    expect(statuses.slice(0, 30).every((s) => s === null)).toBe(true);
    expect(statuses[30]).toBe(429);
    // From another address they start fresh.
    expect(await checkAlbumUploadLimits("video", who({ device: device("minted-x", true), ip: "198.51.100.9" }), store)).toBeNull();
  });

  it("caps an event at 300 videos an hour across devices and addresses (a script that mints cookies)", async () => {
    const store = memoryStore();
    let allowed = 0;
    let lastStatus: number | null = null;
    for (let i = 0; i < 301; i++) {
      const res = await checkAlbumUploadLimits("video", who({ device: device(`bot-${i}`), ip: `198.51.100.${i % 250}` }), store);
      if (!res) allowed += 1;
      lastStatus = res?.status ?? null;
    }
    expect(allowed).toBe(300);
    expect(lastStatus).toBe(429);
  });

  it("holds one IP to 150 videos an hour whatever cookies it sends, leaving the rest of the event's 300 to other addresses", async () => {
    const store = memoryStore();
    let allowed = 0;
    for (let i = 0; i < 160; i++) {
      if (!(await checkAlbumUploadLimits("video", who({ device: device(`minted-${i}`) }), store))) allowed += 1;
    }
    expect(allowed).toBe(150);
    const refused = (await checkAlbumUploadLimits("video", who({ device: device("minted-next") }), store))!;
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "Прикачивте многу видеа — обидете се повторно за неколку минути." });
    // A guest elsewhere (mobile data) still uploads: the event's cap was not used up by that one address.
    expect(await checkAlbumUploadLimits("video", who({ device: device("guest-on-4g"), ip: "198.51.100.9" }), store)).toBeNull();
  });

  it("holds one IP to its ceiling whatever cookies it sends (photos: 3000 an hour)", async () => {
    const store = memoryStore();
    let allowed = 0;
    // Two albums' worth of the event cap would fit, so the event cap is not what stops this.
    for (let i = 0; i < 3001; i++) {
      const res = await checkAlbumUploadLimits("photo", who({ device: device(`bot-${i}`), eventId: `event-${i % 2}` }), store);
      if (!res) allowed += 1;
    }
    expect(allowed).toBe(3000);
  });

  it("photos: 120 per device, with the photo wording", async () => {
    const store = memoryStore();
    const statuses = await starts("photo", 121, {}, store);
    expect(statuses.slice(0, 120).every((s) => s === null)).toBe(true);
    expect(statuses[120]).toBe(429);
    expect(ALBUM_LIMIT_MESSAGES.photo).toBe("Прикачивте многу фотографии — обидете се повторно за неколку минути.");
    expect(await (await checkAlbumUploadLimits("photo", who(), store))!.json()).toEqual({ error: ALBUM_LIMIT_MESSAGES.photo });
  });

  it("never stores a raw device id, IP or album token in a key", async () => {
    const store = memoryStore();
    await checkAlbumUploadLimits("video", who(), store);
    const keys = Array.from(store.hits.keys()).join(" ");
    for (const raw of ["device-a", "203.0.113.7", TOKEN, "event-1"]) expect(keys).not.toContain(raw);
  });
});
