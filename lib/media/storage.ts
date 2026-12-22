import "server-only";
import { randomUUID } from "crypto";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { sweepStaleUploads } from "@/lib/storage-cleanup";
import type { ReadBytes } from "@/lib/media/duration";
import { ALBUM_PREFIX, albumUploadsGoToR2, isR2Path, moveR2Object, presignDownload, presignUpload, removeR2Objects, sweepStaleR2Uploads } from "@/lib/media/r2";

// Album files are in Cloudflare R2 when their path starts with "albums/"
// (lib/media/r2.ts) and in Supabase Storage otherwise: every function below
// that takes a path works for both.

/**
 * Private bucket for guests' album photos and video greetings from before R2
 * (0080), and for the couple's agenda photos, which stay here.
 */
export const MEDIA_BUCKET = "event-media";

/**
 * Unconfirmed photo uploads (0081): capped at 15 MB by the bucket itself, since
 * a signed URL can't bound what is PUT through it. Videos wait in MEDIA_BUCKET.
 */
export const PHOTO_UPLOAD_BUCKET = "event-media-uploads";

/** Where signed uploads land until confirmed: pending/<event>/<uuid>. */
export const PENDING_PREFIX = "pending";

/** Where the browser sends a file: straight to `url` (R2), or to Supabase with the token. */
export type MediaUpload = { path: string; url: string } | { path: string; token: string; bucket: string };

/** A signed upload for a server-chosen pending path; `supabaseBucket` is used when R2 is off. */
export async function createMediaUpload(eventId: string, bytes: number, supabaseBucket: string): Promise<MediaUpload> {
  const pending = `${PENDING_PREFIX}/${eventId}/${randomUUID()}`;
  if (albumUploadsGoToR2()) {
    const path = `${ALBUM_PREFIX}${pending}`;
    return { path, url: await presignUpload(path, bytes) };
  }
  const { data, error } = await createServiceRoleClient().storage.from(supabaseBucket).createSignedUploadUrl(pending);
  if (error) throw error;
  return { path: data.path, token: data.token, bucket: supabaseBucket };
}

/**
 * Gives a checked upload its final name, in the store it was uploaded to;
 * returns that path. `etag` is what readObjectHead saw: in R2 a file swapped
 * since then is refused.
 */
export async function moveToAlbum(from: string, name: string, mime: string, fromBucket: string, etag: string | null): Promise<string> {
  if (isR2Path(from)) {
    const to = `${ALBUM_PREFIX}${name}`;
    if (!etag) throw new Error("R2 gave no ETag for the upload");
    await moveR2Object(from, to, mime, etag);
    return to;
  }
  const { error } = await createServiceRoleClient().storage.from(fromBucket).move(from, name, { destinationBucket: MEDIA_BUCKET });
  if (error) throw error;
  return name;
}

/** Supabase Storage refuses a request to sign more paths than this. */
const MAX_SIGNED_PATHS = 1000;

/** Links to view album files, by path; a file Storage could not sign is missing from the answer. */
export async function signedViewUrls(paths: string[], seconds: number): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const inSupabase = paths.filter((p) => !isR2Path(p));
  for (let i = 0; i < inSupabase.length; i += MAX_SIGNED_PATHS) {
    const { data, error } = await createServiceRoleClient()
      .storage.from(MEDIA_BUCKET)
      .createSignedUrls(inSupabase.slice(i, i + MAX_SIGNED_PATHS), seconds);
    if (error) throw error;
    for (const s of data ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }
  await Promise.all(paths.filter(isR2Path).map(async (p) => urls.set(p, await presignDownload(p, seconds))));
  return urls;
}

async function signedReadUrl(path: string, bucket: string, seconds: number): Promise<string> {
  if (isR2Path(path)) return presignDownload(path, seconds);
  const { data, error } = await createServiceRoleClient().storage.from(bucket).createSignedUrl(path, seconds);
  if (error || !data) throw error ?? new Error("signed URL missing");
  return data.signedUrl;
}

const HEAD_BYTES = 32;

/** `etag` names this exact content: pass it on so later steps work on the same file. */
export type ObjectHead = { head: Uint8Array; size: number; etag: string | null };

/**
 * The first bytes of a stored object and its full size, without downloading
 * it: a ranged GET on a short-lived signed URL. The size comes from
 * Content-Range ("bytes 0-31/12345"), so it is what Storage holds, not what
 * the browser declared.
 */
export async function readObjectHead(path: string, bucket = MEDIA_BUCKET): Promise<ObjectHead | null> {
  // A storage server under load sometimes answers this read with an error
  // just after a large upload (seen on CI): retried twice before the upload
  // is called invalid, so a guest isn't told their photo failed.
  for (let attempt = 0; ; attempt++) {
    const result = await readObjectHeadOnce(path, bucket);
    if (result || attempt >= HEAD_READ_RETRY_MS.length) return result;
    await new Promise((resolve) => setTimeout(resolve, HEAD_READ_RETRY_MS[attempt]));
  }
}

/** Pauses before each retry of readObjectHead. */
const HEAD_READ_RETRY_MS = [300, 1000];

async function readObjectHeadOnce(path: string, bucket: string): Promise<ObjectHead | null> {
  const url = await signedReadUrl(path, bucket, 60).catch(() => null);
  if (!url) return null;
  const response = await fetch(url, { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` }, cache: "no-store" }).catch(() => null);
  if (!response || !response.ok || !response.body) return null;

  const range = response.headers.get("content-range")?.match(/\/(\d+)$/);
  const size = range ? Number(range[1]) : Number(response.headers.get("content-length") ?? NaN);
  if (!Number.isFinite(size)) {
    void response.body.cancel().catch(() => {});
    return null;
  }

  const reader = response.body.getReader();
  const head = new Uint8Array(Math.min(HEAD_BYTES, size));
  let offset = 0;
  while (offset < head.length) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.length, head.length - offset);
    head.set(value.subarray(0, take), offset);
    offset += take;
  }
  // Not awaited: under Next.js's patched fetch, cancelling a body that was
  // already read to its end never settles, which hung confirm requests.
  void reader.cancel().catch(() => {});
  return { head: head.subarray(0, offset), size, etag: response.headers.get("etag") };
}

/**
 * Reads parts of a stored object over one signed URL. A failed read throws
 * (the caller can try again); a range past the end is null. With `etag`, an
 * R2 file that changed since is a failed read.
 */
export async function objectReader(path: string, bucket = MEDIA_BUCKET, etag: string | null = null): Promise<ReadBytes> {
  const url = await signedReadUrl(path, bucket, 5 * 60);
  return async (start, length) => {
    const response = await fetch(url, { headers: { Range: `bytes=${start}-${start + length - 1}` }, cache: "no-store" });
    if (response.status === 416) return null;
    if (response.status !== 206) {
      void response.body?.cancel().catch(() => {});
      throw new Error(`storage range read failed: ${response.status}`);
    }
    if (etag && isR2Path(path) && response.headers.get("etag") !== etag) {
      void response.body?.cancel().catch(() => {});
      throw new Error("the upload changed while it was being checked");
    }
    return new Uint8Array(await response.arrayBuffer());
  };
}

export async function removeObject(path: string, bucket = MEDIA_BUCKET): Promise<void> {
  if (isR2Path(path)) {
    // Like Supabase's remove() below, a failed delete is not thrown: the caller is already reporting why.
    await removeR2Objects([path]).catch(() => {});
    return;
  }
  await createServiceRoleClient().storage.from(bucket).remove([path]);
}

/**
 * Uploads never confirmed (tab closed, file refused mid-way) are removed once
 * older than `maxAgeMs` (default a day). Run by the daily storage cron.
 */
export async function sweepStalePendingMedia(maxAgeMs = 24 * 60 * 60 * 1000): Promise<{ removed: number }> {
  let removed = 0;
  // The last two: the venue's logo, showcase and dish photos (lib/venue/photo-upload.ts).
  for (const bucket of [PHOTO_UPLOAD_BUCKET, MEDIA_BUCKET, "event-showcase-photos", "menu-item-photos"]) removed += await sweepStaleUploads(bucket, PENDING_PREFIX, maxAgeMs);
  removed += await sweepStaleR2Uploads(maxAgeMs);
  return { removed };
}

/** The object's bytes as a stream (for "download all"); nothing is buffered. */
export async function openObjectStream(path: string, bucket = MEDIA_BUCKET): Promise<ReadableStream<Uint8Array>> {
  const response = await fetch(await signedReadUrl(path, bucket, 15 * 60), { cache: "no-store" });
  if (!response.ok || !response.body) throw new Error(`storage download failed: ${response.status}`);
  return response.body;
}
