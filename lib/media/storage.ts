import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { sweepStaleUploads } from "@/lib/storage-cleanup";
import type { ReadBytes } from "@/lib/media/duration";

/** Private bucket for guests' album photos and video greetings (0080). */
export const MEDIA_BUCKET = "event-media";

/**
 * Unconfirmed photo uploads (0081): capped at 15 MB by the bucket itself, since
 * a signed URL can't bound what is PUT through it. Videos wait in MEDIA_BUCKET.
 */
export const PHOTO_UPLOAD_BUCKET = "event-media-uploads";

/** Where signed uploads land until confirmed: pending/<event>/<uuid>. */
export const PENDING_PREFIX = "pending";

const HEAD_BYTES = 32;

/**
 * The first bytes of a stored object and its full size, without downloading
 * it: a ranged GET on a short-lived signed URL. The size comes from
 * Content-Range ("bytes 0-31/12345"), so it is what Storage holds, not what
 * the browser declared.
 */
export async function readObjectHead(path: string, bucket = MEDIA_BUCKET): Promise<{ head: Uint8Array; size: number } | null> {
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

async function readObjectHeadOnce(path: string, bucket: string): Promise<{ head: Uint8Array; size: number } | null> {
  const { data, error } = await createServiceRoleClient().storage.from(bucket).createSignedUrl(path, 60);
  if (error || !data) return null;
  const response = await fetch(data.signedUrl, { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` }, cache: "no-store" }).catch(() => null);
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
  return { head: head.subarray(0, offset), size };
}

/**
 * Reads parts of a stored object over one signed URL. A failed read throws
 * (the caller can try again); a range past the end is null.
 */
export async function objectReader(path: string, bucket = MEDIA_BUCKET): Promise<ReadBytes> {
  const { data, error } = await createServiceRoleClient().storage.from(bucket).createSignedUrl(path, 5 * 60);
  if (error || !data) throw error ?? new Error("signed URL missing");
  return async (start, length) => {
    const response = await fetch(data.signedUrl, { headers: { Range: `bytes=${start}-${start + length - 1}` }, cache: "no-store" });
    if (response.status === 416) return null;
    if (response.status !== 206) {
      void response.body?.cancel().catch(() => {});
      throw new Error(`storage range read failed: ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  };
}

export async function removeObject(path: string, bucket = MEDIA_BUCKET): Promise<void> {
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
  return { removed };
}

/** The object's bytes as a stream (for "download all"); nothing is buffered. */
export async function openObjectStream(path: string, bucket = MEDIA_BUCKET): Promise<ReadableStream<Uint8Array>> {
  const { data, error } = await createServiceRoleClient().storage.from(bucket).createSignedUrl(path, 15 * 60);
  if (error || !data) throw error ?? new Error("signed URL missing");
  const response = await fetch(data.signedUrl, { cache: "no-store" });
  if (!response.ok || !response.body) throw new Error(`storage download failed: ${response.status}`);
  return response.body;
}
