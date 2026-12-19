import "server-only";
import { randomUUID } from "crypto";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { sniffImageType } from "@/lib/image-type";
import { MAX_PHOTO_BYTES } from "@/lib/media/limits";
import { QUOTA_FULL_ERROR, assertQuotaFor, getStorageLimitBytes, isQuotaRefusal } from "@/lib/media/album";
import { MEDIA_BUCKET, PENDING_PREFIX, PHOTO_UPLOAD_BUCKET, readObjectHead, removeObject } from "@/lib/media/storage";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";

// Guests' album photos (C1, C3, C10); since 0151 the same rows hold their
// album videos too (lib/media/videos), so listing, hiding, deleting and the
// download serve both. Uploads go browser → Storage through a
// signed URL (Vercel's 4.5 MB body limit), then confirm checks the bytes, the
// real size and the quota before the photo joins the album. Each row remembers
// the device that added it (uploader_device, 0200: a hash, lib/media/device),
// so that guest can list and delete their own.

export type EventPhoto = {
  id: string;
  /** Guests add videos to the album too (0151). */
  kind: "photo" | "video";
  url: string;
  width: number | null;
  height: number | null;
  uploaderName: string | null;
  hidden: boolean;
  createdAt: string;
  bytes: number;
};

/** One of a guest's own uploads, as their album page shows it: no name, and nothing about the couple's moderation. */
export type OwnUpload = Pick<EventPhoto, "id" | "kind" | "url" | "createdAt">;

export type PhotoFile = { id: string; path: string; bytes: number; createdAt: string; mime: string; uploaderName: string | null };

export const PHOTO_TOO_LARGE_ERROR = "Фотографијата е преголема (најмногу 15 MB).";
export const UNSUPPORTED_MEDIA_ERROR = "Датотеката не е поддржана слика. Изберете JPEG, PNG или WebP.";
export const INVALID_MEDIA_UPLOAD_ERROR = "Неважечко прикачување.";

const ALBUM_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SIGNED_VIEW_SECONDS = 60 * 60;

/**
 * The id in a pending upload's path (`pending/<event>/<id>`), or null when the
 * path is not one of this event's. It becomes the album row's id, which is
 * what makes confirming idempotent: a second confirm of the same upload (the
 * first one's answer was lost on the way) finds that row instead of failing
 * or adding the file twice.
 */
export function pendingUploadId(eventId: string, path: string): string | null {
  return new RegExp(`^${PENDING_PREFIX}/${eventId}/(${UUID})$`).exec(path)?.[1] ?? null;
}

/** True when this pending upload already joined the album (see `pendingUploadId`). */
export async function albumUploadConfirmed(eventId: string, id: string): Promise<boolean> {
  const { data, error } = await createServiceRoleClient().from("event_photos").select("id").eq("event_id", eventId).eq("id", id).maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** Step 1: a signed upload for a server-chosen path, if the album has room. */
export async function createPhotoUpload(eventId: string, declaredBytes: number): Promise<{ path: string; token: string; bucket: string }> {
  if (declaredBytes > MAX_PHOTO_BYTES) throw new Error(PHOTO_TOO_LARGE_ERROR);
  await assertQuotaFor(eventId, declaredBytes);
  const { data, error } = await createServiceRoleClient()
    .storage.from(PHOTO_UPLOAD_BUCKET)
    .createSignedUploadUrl(`${PENDING_PREFIX}/${eventId}/${randomUUID()}`);
  if (error) throw error;
  return { path: data.path, token: data.token, bucket: PHOTO_UPLOAD_BUCKET };
}

/**
 * Step 2: the uploaded bytes must be a JPEG, PNG or WebP of at most 15 MB
 * that still fits the album; then the file moves to its final name (extension
 * from the sniffed type) and gets its row. Anything refused is deleted.
 * Confirming the same upload again answers with the same id.
 */
export async function confirmPhotoUpload(
  eventId: string,
  input: { path: string; uploaderName?: string | null; uploaderDevice?: string | null; width?: number; height?: number },
): Promise<{ id: string }> {
  const id = pendingUploadId(eventId, input.path);
  if (!id) throw new Error(INVALID_MEDIA_UPLOAD_ERROR);
  const object = await readObjectHead(input.path, PHOTO_UPLOAD_BUCKET);
  if (!object) {
    // Confirmed before (the file has moved on): the same answer again.
    if (await albumUploadConfirmed(eventId, id)) return { id };
    throw new Error(INVALID_MEDIA_UPLOAD_ERROR);
  }

  const refuse = async (message: string): Promise<never> => {
    await removeObject(input.path, PHOTO_UPLOAD_BUCKET);
    throw new Error(message);
  };
  if (object.size > MAX_PHOTO_BYTES) return refuse(PHOTO_TOO_LARGE_ERROR);
  const extension = sniffImageType(object.head);
  if (extension !== "jpg" && extension !== "png" && extension !== "webp") return refuse(UNSUPPORTED_MEDIA_ERROR);
  try {
    await assertQuotaFor(eventId, object.size);
  } catch (err) {
    return refuse((err as Error).message);
  }

  const client = createServiceRoleClient();
  const finalPath = `${eventId}/photos/${id}.${extension}`;
  const { error: moveError } = await client.storage.from(PHOTO_UPLOAD_BUCKET).move(input.path, finalPath, { destinationBucket: MEDIA_BUCKET });
  if (moveError) {
    // Two confirms of the same upload at once: the other one moved the file.
    if (await albumUploadConfirmed(eventId, id)) return { id };
    throw moveError;
  }

  const uploaderName = input.uploaderName?.trim().slice(0, 120) || null;
  const { error } = await insertAlbumFile({
    id,
    eventId,
    path: finalPath,
    bytes: object.size,
    mime: ALBUM_TYPES[extension],
    width: input.width,
    height: input.height,
    uploaderName,
    uploaderDevice: input.uploaderDevice,
  });
  if (error) {
    // 23505: the row is already there, and this file is its file — it stays.
    if (error.code === "23505") return { id };
    await removeObject(finalPath);
    throw isQuotaRefusal(error) ? new Error(QUOTA_FULL_ERROR) : error;
  }
  return { id };
}

/**
 * The album row of a file already at its final name. The quota is checked
 * again in the same step (0238 add_event_photo): the check before the move
 * cannot see uploads being confirmed at the same moment.
 */
export async function insertAlbumFile(file: {
  id: string;
  eventId: string;
  path: string;
  bytes: number;
  mime: string;
  width?: number;
  height?: number;
  uploaderName: string | null;
  uploaderDevice?: string | null;
}) {
  return createServiceRoleClient().rpc("add_event_photo", {
    p_id: file.id,
    p_event_id: file.eventId,
    p_storage_path: file.path,
    p_bytes: file.bytes,
    p_mime: file.mime,
    p_width: file.width ?? null,
    p_height: file.height ?? null,
    p_uploader_name: file.uploaderName,
    p_uploader_device: file.uploaderDevice ?? null,
    p_limit: await getStorageLimitBytes(file.eventId),
  });
}

type PhotoRow = {
  id: string;
  storage_path: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  uploader_name: string | null;
  hidden_at: string | null;
  created_at: string;
};

/** The couple's album, newest first, with signed links valid for an hour. */
export async function listPhotos(
  eventId: string,
  opts: { includeHidden?: boolean; limit?: number; before?: string; uploaderDevice?: string } = {},
): Promise<EventPhoto[]> {
  const client = createServiceRoleClient();
  let query = client
    .from("event_photos")
    .select("id, storage_path, mime, bytes, width, height, uploader_name, hidden_at, created_at")
    .eq("event_id", eventId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(opts.limit ?? 60);
  if (!opts.includeHidden) query = query.is("hidden_at", null);
  if (opts.before) query = query.lt("created_at", opts.before);
  if (opts.uploaderDevice !== undefined) query = query.eq("uploader_device", opts.uploaderDevice);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as PhotoRow[];
  if (rows.length === 0) return [];

  const { data: signed, error: signError } = await client.storage
    .from(MEDIA_BUCKET)
    .createSignedUrls(rows.map((r) => r.storage_path), SIGNED_VIEW_SECONDS);
  if (signError) throw signError;
  const urls = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));

  return rows.map((r) => ({
    id: r.id,
    kind: r.mime.startsWith("video/") ? "video" : "photo",
    url: urls.get(r.storage_path) ?? "",
    width: r.width,
    height: r.height,
    uploaderName: r.uploader_name,
    hidden: r.hidden_at !== null,
    createdAt: r.created_at,
    bytes: Number(r.bytes),
  }));
}

export async function setPhotoHidden(eventId: string, photoId: string, hidden: boolean): Promise<void> {
  const { error } = await createServiceRoleClient()
    .from("event_photos")
    .update({ hidden_at: hidden ? new Date().toISOString() : null })
    .eq("event_id", eventId)
    .eq("id", photoId);
  if (error) throw error;
}

/** Deletes the photo; the 0080 trigger queues its file, drained right away. */
export async function deletePhoto(eventId: string, photoId: string): Promise<void> {
  const { error } = await createServiceRoleClient().from("event_photos").delete().eq("event_id", eventId).eq("id", photoId);
  if (error) throw error;
  await drainStorageCleanupQueue().catch(() => {}); // the daily cron retries
}

/**
 * "Вашите прикачени" (0200): what the device behind `uploaderDevice` (its
 * hash for this event) added to the album, newest first. Ones the couple hid
 * are listed like the rest — the guest isn't told about the moderation — and
 * ones the couple deleted are simply gone.
 */
export async function listOwnUploads(
  eventId: string,
  uploaderDevice: string,
  opts: { limit?: number; before?: string } = {},
): Promise<OwnUpload[]> {
  if (!uploaderDevice) return [];
  const photos = await listPhotos(eventId, { ...opts, includeHidden: true, uploaderDevice });
  return photos.map(({ id, kind, url, createdAt }) => ({ id, kind, url, createdAt }));
}

/**
 * A guest deletes one of their own uploads: only a row of this event that
 * this device added. Returns false when nothing matched. The file follows
 * the row the same way as when the couple deletes it.
 */
export async function deleteOwnUpload(eventId: string, uploaderDevice: string, photoId: string): Promise<boolean> {
  if (!uploaderDevice) return false;
  const { data, error } = await createServiceRoleClient()
    .from("event_photos")
    .delete()
    .eq("event_id", eventId)
    .eq("id", photoId)
    .eq("uploader_device", uploaderDevice)
    .select("id");
  if (error) throw error;
  if ((data ?? []).length === 0) return false;
  await drainStorageCleanupQueue().catch(() => {}); // the daily cron retries
  return true;
}

/**
 * Every visible photo and video, oldest first, for "download all". `before`
 * (an ISO timestamp fixed when the download page rendered) keeps only files
 * added before it, so the ZIP parts don't shift when guests upload between
 * part requests (lib/media/download-pin.ts).
 */
export async function listPhotoFiles(eventId: string, before?: string): Promise<PhotoFile[]> {
  const files: PhotoFile[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    let query = createServiceRoleClient()
      .from("event_photos")
      .select("id, storage_path, bytes, mime, uploader_name, created_at")
      .eq("event_id", eventId)
      .is("hidden_at", null);
    if (before) query = query.lt("created_at", before);
    const { data, error } = await query
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    for (const r of data ?? []) {
      files.push({ id: r.id, path: r.storage_path, bytes: Number(r.bytes), createdAt: r.created_at, mime: r.mime, uploaderName: r.uploader_name });
    }
    if ((data ?? []).length < PAGE) return files;
  }
}

/** One album file for the couple's single download; null when the id is not this event's. */
export async function getPhotoFile(
  eventId: string,
  id: string,
): Promise<{ path: string; mime: string; uploaderName: string | null; createdAt: string } | null> {
  const { data, error } = await createServiceRoleClient()
    .from("event_photos")
    .select("storage_path, mime, uploader_name, created_at")
    .eq("event_id", eventId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { path: data.storage_path, mime: data.mime, uploaderName: data.uploader_name, createdAt: data.created_at };
}
