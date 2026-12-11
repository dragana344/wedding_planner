import "server-only";
import { randomUUID } from "crypto";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { sniffImageType } from "@/lib/image-type";
import { MAX_PHOTO_BYTES } from "@/lib/media/limits";
import { MEDIA_BUCKET, PENDING_PREFIX, PHOTO_UPLOAD_BUCKET, readObjectHead, removeObject } from "@/lib/media/storage";
import { pendingUploadId, INVALID_MEDIA_UPLOAD_ERROR, PHOTO_TOO_LARGE_ERROR, UNSUPPORTED_MEDIA_ERROR } from "@/lib/media/photos";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";
import { AGENDA_ITEM_GONE_ERROR, COLUMNS, type AgendaItem } from "@/lib/couple/agenda";

// D2: an optional photo on an agenda item. Same two-step upload as the album
// (browser -> signed upload -> confirm), but the file ends up in the private
// event-media bucket under <event>/agenda/<id>.<ext> and is only ever shown
// to the couple through a short signed link (the GET route). The signed link
// is never stored.

const TYPES = new Set(["jpg", "png", "webp"]);
const VIEW_SECONDS = 60;

async function itemOf(eventId: string, itemId: string): Promise<AgendaItem | null> {
  const { data, error } = await createServiceRoleClient().from("event_agenda_items").select(COLUMNS).eq("id", itemId).eq("event_id", eventId).maybeSingle();
  if (error) throw error;
  return data;
}

/** Step 1: a signed upload for a server-chosen staging path. The item must be this event's. */
export async function createAgendaPhotoUpload(eventId: string, itemId: string): Promise<{ path: string; token: string; bucket: string }> {
  if (!(await itemOf(eventId, itemId))) throw new Error(AGENDA_ITEM_GONE_ERROR);
  const { data, error } = await createServiceRoleClient()
    .storage.from(PHOTO_UPLOAD_BUCKET)
    .createSignedUploadUrl(`${PENDING_PREFIX}/${eventId}/${randomUUID()}`);
  if (error) throw error;
  return { path: data.path, token: data.token, bucket: PHOTO_UPLOAD_BUCKET };
}

/**
 * Step 2: the bytes must be a JPEG, PNG or WebP of at most 15 MB; the file
 * moves to `<event>/agenda/<id>.<ext>` and the item points at it (the old
 * file is queued for deletion by the 0211 trigger). Confirming the same
 * upload twice answers with the item as it is. A refused file is deleted.
 */
export async function confirmAgendaPhotoUpload(eventId: string, itemId: string, uploadPath: string): Promise<AgendaItem> {
  const uploadId = pendingUploadId(eventId, uploadPath);
  if (!uploadId) throw new Error(INVALID_MEDIA_UPLOAD_ERROR);
  const item = await itemOf(eventId, itemId);
  if (!item) throw new Error(AGENDA_ITEM_GONE_ERROR);

  const object = await readObjectHead(uploadPath, PHOTO_UPLOAD_BUCKET);
  if (!object) {
    // Confirmed before (the file has moved on): the same answer again.
    if (item.photo_path?.startsWith(`${eventId}/agenda/${uploadId}.`)) return item;
    throw new Error(INVALID_MEDIA_UPLOAD_ERROR);
  }
  const refuse = async (message: string): Promise<never> => {
    await removeObject(uploadPath, PHOTO_UPLOAD_BUCKET);
    throw new Error(message);
  };
  if (object.size > MAX_PHOTO_BYTES) return refuse(PHOTO_TOO_LARGE_ERROR);
  const extension = sniffImageType(object.head);
  if (!extension || !TYPES.has(extension)) return refuse(UNSUPPORTED_MEDIA_ERROR);

  const client = createServiceRoleClient();
  const finalPath = `${eventId}/agenda/${uploadId}.${extension}`;
  const { error: moveError } = await client.storage.from(PHOTO_UPLOAD_BUCKET).move(uploadPath, finalPath, { destinationBucket: MEDIA_BUCKET });
  if (moveError) {
    // Two confirms at once: the other one moved the file.
    const again = await itemOf(eventId, itemId);
    if (again?.photo_path === finalPath) return again;
    throw moveError;
  }

  const { data, error } = await client
    .from("event_agenda_items")
    .update({ photo_path: finalPath })
    .eq("id", itemId)
    .eq("event_id", eventId)
    .select(COLUMNS)
    .maybeSingle();
  if (error || !data) {
    // The row failed or went away meanwhile: the file has no owner.
    await removeObject(finalPath);
    if (error) throw error;
    throw new Error(AGENDA_ITEM_GONE_ERROR);
  }
  await drainStorageCleanupQueue().catch(() => {}); // the replaced file; the hourly cron retries on failure
  return data;
}

/** Takes the photo off the item (the file is queued for deletion by the trigger). */
export async function removeAgendaPhoto(eventId: string, itemId: string): Promise<AgendaItem> {
  const { data, error } = await createServiceRoleClient()
    .from("event_agenda_items")
    .update({ photo_path: null })
    .eq("id", itemId)
    .eq("event_id", eventId)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(AGENDA_ITEM_GONE_ERROR);
  await drainStorageCleanupQueue().catch(() => {});
  return data;
}

/** A 60-second link to the item's photo, or null when it has none. Never stored. */
export async function agendaPhotoViewUrl(eventId: string, itemId: string): Promise<string | null> {
  const item = await itemOf(eventId, itemId);
  if (!item) throw new Error(AGENDA_ITEM_GONE_ERROR);
  if (!item.photo_path) return null;
  const { data, error } = await createServiceRoleClient().storage.from(MEDIA_BUCKET).createSignedUrl(item.photo_path, VIEW_SECONDS);
  if (error || !data) throw error ?? new Error("Не успеа вчитувањето на фотографијата.");
  return data.signedUrl;
}
