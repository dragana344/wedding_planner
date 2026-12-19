import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { confirmPhotoUpload, createPhotoUpload, deletePhoto, listPhotoFiles, listPhotos, INVALID_MEDIA_UPLOAD_ERROR, UNSUPPORTED_MEDIA_ERROR } from "@/lib/media/photos";
import { confirmAlbumVideo, createVideoUpload } from "@/lib/media/videos";
import { createGreeting, listGreetings } from "@/lib/media/greetings";
import { objectReader, openObjectStream, readObjectHead } from "@/lib/media/storage";
import { listR2Objects, sweepStaleR2Uploads } from "@/lib/media/r2";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";

// The guests' album in Cloudflare R2 (0242). Supabase's own S3 endpoint stands
// in for R2 (scripts/write-test-env.mjs); it enforces the signed size the way
// R2 has to, which scripts/check-r2-media.mjs checks on the real bucket.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let venueId: string;
let eventId: string;

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3, 4, 5, 6]);
const MP4 = Uint8Array.from([0, 0, 0, 0x18, ...Array.from(new TextEncoder().encode("ftypisom")), 0, 0, 2, 0, 9, 9, 9, 9]);

const put = (url: string, bytes: Uint8Array<ArrayBuffer>, type: string) => fetch(url, { method: "PUT", headers: { "content-type": type }, body: bytes });

async function start(kind: "photo" | "video", bytes: number) {
  const upload = await (kind === "photo" ? createPhotoUpload : createVideoUpload)(eventId, bytes);
  if (!("url" in upload)) throw new Error("expected an R2 upload");
  return upload;
}

async function send(kind: "photo" | "video", bytes: Uint8Array<ArrayBuffer>, type = kind === "photo" ? "image/jpeg" : "video/mp4") {
  const upload = await start(kind, bytes.length);
  expect((await put(upload.url, bytes, type)).status).toBe(200);
  return upload;
}

const keys = async (folder = "") => (await listR2Objects(`albums/${folder}`)).map((f) => f.key).filter((k) => k.includes(eventId));

async function newEvent(name: string): Promise<string> {
  const { data, error } = await admin.from("events").insert({ venue_id: venueId, couple_names: name, event_date: "2027-08-01" }).select("id").single();
  if (error) throw error;
  return data.id;
}

beforeAll(async () => {
  vi.stubEnv("R2_MEDIA_ORIGIN", new URL(process.env.R2_MEDIA_ENDPOINT!).origin);
  const { data } = await admin.from("venues").insert({ name: "R2 Venue" }).select("id").single();
  venueId = data!.id;
  eventId = await newEvent("R2 One");
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
  await drainStorageCleanupQueue();
  vi.unstubAllEnvs();
});

describe("album files in R2", () => {
  it("takes a photo through upload, confirm, viewing, download and deletion", async () => {
    const { path } = await send("photo", JPEG);
    expect(path).toMatch(new RegExp(`^albums/pending/${eventId}/[0-9a-f-]{36}$`));
    const { id } = await confirmPhotoUpload(eventId, { path, uploaderName: "Тетка Роса" });

    const [file] = await listPhotoFiles(eventId);
    expect(file).toMatchObject({ id, path: `albums/${eventId}/photos/${id}.jpg`, bytes: JPEG.length });
    expect(await keys()).toEqual([file.path]); // the pending upload is gone

    const [photo] = await listPhotos(eventId);
    const viewed = await fetch(photo.url);
    expect(viewed.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await viewed.arrayBuffer())).toEqual(JPEG);
    expect(new Uint8Array(await new Response(await openObjectStream(file.path)).arrayBuffer())).toEqual(JPEG);

    await deletePhoto(eventId, id);
    await vi.waitFor(async () => expect(await keys()).toEqual([]), { timeout: 5000 });
  });

  it("refuses a file bigger than the size the upload was started with", async () => {
    const upload = await start("photo", 10);
    expect((await put(upload.url, new Uint8Array(5000), "image/jpeg")).status).toBe(403);
    expect(await readObjectHead(upload.path)).toBeNull();
  });

  it("deletes an upload that is not a photo", async () => {
    const { path } = await send("photo", new TextEncoder().encode("<html>hello</html>"));
    await expect(confirmPhotoUpload(eventId, { path })).rejects.toThrow(UNSUPPORTED_MEDIA_ERROR);
    expect(await keys("pending/")).toEqual([]);
  });

  it("answers a repeated confirm with the same photo, and a second file sent to the link changes nothing", async () => {
    const upload = await send("photo", JPEG);
    const { id } = await confirmPhotoUpload(eventId, { path: upload.path });
    const other = JPEG.slice();
    other[15] = 99;
    await put(upload.url, other, "image/jpeg");
    expect(await confirmPhotoUpload(eventId, { path: upload.path })).toEqual({ id });
    const stored = await new Response(await openObjectStream(`albums/${eventId}/photos/${id}.jpg`)).arrayBuffer();
    expect(new Uint8Array(stored)).toEqual(JPEG);
    await deletePhoto(eventId, id);
  });

  it("keeps one video when the same upload is confirmed twice at once", async () => {
    const { path } = await send("video", MP4);
    const results = await Promise.allSettled([confirmAlbumVideo(eventId, { path }), confirmAlbumVideo(eventId, { path })]);
    const ids = results.filter((r) => r.status === "fulfilled").map((r) => r.value.id);
    expect(new Set(ids).size).toBe(1);
    const files = (await listPhotoFiles(eventId)).filter((f) => f.mime === "video/mp4");
    expect(files).toHaveLength(1);
    expect((await readObjectHead(files[0].path))?.size).toBe(MP4.length); // its file was not deleted by the loser
    await deletePhoto(eventId, ids[0]);
  });

  it("shows a video greeting from R2", async () => {
    const { path } = await send("video", MP4);
    await createGreeting(eventId, { firstName: "Ана", lastName: "Анева", message: "Среќно!", videoPath: path });
    const [greeting] = await listGreetings(eventId);
    expect(new Uint8Array(await (await fetch(greeting.videoUrl!)).arrayBuffer())).toEqual(MP4);
  });

  it("does not let a used link replace a greeting's video, or an album video through a greeting", async () => {
    const other = MP4.slice();
    other[23] = 1;
    const greet = (videoPath: string) => createGreeting(eventId, { firstName: "Иво", lastName: "Ивов", message: "Среќно!", videoPath });
    const bytesOf = async (path: string) => new Uint8Array(await new Response(await openObjectStream(path)).arrayBuffer());

    const first = await send("video", MP4);
    const { id } = await greet(first.path);
    await put(first.url, other, "video/mp4");
    await expect(greet(first.path)).rejects.toThrow(INVALID_MEDIA_UPLOAD_ERROR);
    const { data: row } = await admin.from("event_greetings").select("video_path").eq("id", id).single();
    expect(await bytesOf(row!.video_path)).toEqual(MP4);

    const second = await send("video", MP4);
    const album = await confirmAlbumVideo(eventId, { path: second.path });
    await put(second.url, other, "video/mp4");
    await greet(second.path); // a greeting of its own, on a file of its own
    const file = (await listPhotoFiles(eventId)).find((f) => f.id === album.id)!;
    expect(await bytesOf(file.path)).toEqual(MP4);
    await deletePhoto(eventId, album.id);
  });

  it("refuses to read on in a file swapped after it was checked", async () => {
    const upload = await send("photo", JPEG);
    const checked = await readObjectHead(upload.path);
    const other = JPEG.slice();
    other[15] = 99;
    await put(upload.url, other, "image/jpeg");
    const read = await objectReader(upload.path, undefined, checked!.etag);
    await expect(read(0, 4)).rejects.toThrow();
  });

  it("still shows and deletes a photo stored in Supabase before the switch", async () => {
    const old = `${eventId}/photos/old.jpg`;
    await admin.storage.from("event-media").upload(old, new Blob([JPEG], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    const { data } = await admin
      .from("event_photos")
      .insert({ event_id: eventId, storage_path: old, bytes: JPEG.length, mime: "image/jpeg", consent_at: new Date().toISOString() })
      .select("id")
      .single();
    const photo = (await listPhotos(eventId)).find((p) => p.id === data!.id)!;
    expect(photo.url).toContain("/storage/v1/object/sign/event-media/");
    expect((await fetch(photo.url)).status).toBe(200);
    await deletePhoto(eventId, photo.id);
    await vi.waitFor(async () => expect(await readObjectHead(old)).toBeNull(), { timeout: 5000 });
  });

  it("deletes an erased event's files from R2", async () => {
    const mine = eventId;
    eventId = await newEvent("R2 Erased");
    try {
      const { path } = await send("photo", JPEG);
      await confirmPhotoUpload(eventId, { path });
      expect(await keys()).toHaveLength(1);
      const { error } = await admin.from("events").update({ personal_data_erased_at: new Date().toISOString() }).eq("id", eventId);
      expect(error).toBeNull();
      await vi.waitFor(
        async () => {
          await drainStorageCleanupQueue();
          expect(await keys()).toEqual([]);
        },
        { timeout: 5000 },
      );
    } finally {
      eventId = mine;
    }
  });

  it("sweeps uploads that were never confirmed, and only once they are old enough", async () => {
    const { path } = await send("photo", JPEG);
    await sweepStaleR2Uploads(60 * 60 * 1000);
    expect(await readObjectHead(path)).not.toBeNull();
    await sweepStaleR2Uploads(-60_000);
    expect(await readObjectHead(path)).toBeNull();
  });

  it("keeps using Supabase when the build's security policy does not allow the R2 address", async () => {
    vi.stubEnv("R2_MEDIA_ORIGIN", "");
    try {
      expect(await createPhotoUpload(eventId, 100)).toMatchObject({ bucket: "event-media-uploads", path: expect.stringMatching(/^pending\//) });
    } finally {
      vi.stubEnv("R2_MEDIA_ORIGIN", new URL(process.env.R2_MEDIA_ENDPOINT!).origin);
    }
  });
});
