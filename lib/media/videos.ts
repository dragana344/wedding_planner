import "server-only";
import { randomUUID } from "crypto";
import { sniffVideoType } from "@/lib/media/sniff";
import { videoSeconds } from "@/lib/media/duration";
import { MAX_VIDEO_BYTES, storedVideoFits, videoSecondsLimit, videoTooLongError } from "@/lib/media/limits";
import { QUOTA_FULL_ERROR, assertQuotaFor, isQuotaRefusal } from "@/lib/media/album";
import { getEventFeatures } from "@/lib/entitlements/server";
import { MEDIA_BUCKET, createMediaUpload, moveToAlbum, objectReader, readObjectHead, removeObject, type MediaUpload } from "@/lib/media/storage";
import { isR2Path } from "@/lib/media/r2";
import { INVALID_MEDIA_UPLOAD_ERROR, albumUploadConfirmed, insertAlbumFile, pendingUploadId } from "@/lib/media/photos";

// Guests' videos: a video greeting (C7) or a video in the shared album (0151).
// Both go browser → Storage through a signed URL, then a confirm step checks
// the bytes, the size, the quota and the length (the package's
// max_video_seconds) before the file gets its final name. The browser checks
// the length first, so a long video is not uploaded for nothing; the confirm
// step reads it from the file itself.

export const VIDEO_TOO_LARGE_ERROR = "Видеото е преголемо (најмногу 500 MB).";
export const UNSUPPORTED_VIDEO_ERROR = "Видеото не е поддржано. Снимете MP4, MOV или WebM.";

const VIDEO_MIME = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" } as const;

export async function createVideoUpload(eventId: string, declaredBytes: number): Promise<MediaUpload> {
  if (declaredBytes > MAX_VIDEO_BYTES) throw new Error(VIDEO_TOO_LARGE_ERROR);
  await assertQuotaFor(eventId, declaredBytes);
  return createMediaUpload(eventId, declaredBytes, MEDIA_BUCKET);
}

/**
 * Checks an uploaded video and moves it to its final name; returns path, size
 * and type. In R2 album videos and greeting videos have folders of their own,
 * so one upload used for both never leaves two rows on one file.
 */
export async function acceptVideo(eventId: string, pendingPath: string, folder: "videos" | "greetings" = "videos"): Promise<{ path: string; bytes: number; mime: string }> {
  const id = pendingUploadId(eventId, pendingPath);
  if (!id) throw new Error(INVALID_MEDIA_UPLOAD_ERROR);
  const object = await readObjectHead(pendingPath);
  if (!object) throw new Error(INVALID_MEDIA_UPLOAD_ERROR);

  const refuse = async (message: string): Promise<never> => {
    await removeObject(pendingPath);
    throw new Error(message);
  };
  if (object.size > MAX_VIDEO_BYTES) return refuse(VIDEO_TOO_LARGE_ERROR);
  const extension = sniffVideoType(object.head);
  if (!extension) return refuse(UNSUPPORTED_VIDEO_ERROR);
  const limit = videoSecondsLimit((await getEventFeatures(eventId)).max_video_seconds);
  // 0 (no videos in the package) is refused by the callers, with their own message.
  if (limit) {
    const seconds = await videoSeconds(extension, object.size, await objectReader(pendingPath, MEDIA_BUCKET, object.etag));
    if (!storedVideoFits(limit, seconds, object.size)) return refuse(videoTooLongError(limit));
  }
  try {
    await assertQuotaFor(eventId, object.size);
  } catch (err) {
    return refuse((err as Error).message);
  }

  // In R2 two confirms of one upload can both copy it (S3 has no move): the
  // upload's own id as the name makes that one file, and the row's unique path
  // lets only one of them in.
  const name = isR2Path(pendingPath) ? `${eventId}/${folder}/${id}.${extension}` : `${eventId}/videos/${randomUUID()}.${extension}`;
  const finalPath = await moveToAlbum(pendingPath, name, VIDEO_MIME[extension], MEDIA_BUCKET, object.etag);
  return { path: finalPath, bytes: object.size, mime: VIDEO_MIME[extension] };
}

/**
 * A guest's video joins the shared album, next to the photos (event_photos,
 * 0151). The row takes the pending upload's id, so confirming the same upload
 * again (the first answer was lost) answers with that row and adds nothing.
 */
export async function confirmAlbumVideo(
  eventId: string,
  input: { path: string; uploaderName?: string | null; uploaderDevice?: string | null },
): Promise<{ id: string }> {
  const id = pendingUploadId(eventId, input.path);
  if (!id) throw new Error(INVALID_MEDIA_UPLOAD_ERROR);
  if (isR2Path(input.path) && (await albumUploadConfirmed(eventId, id))) return { id };
  let video: Awaited<ReturnType<typeof acceptVideo>>;
  try {
    video = await acceptVideo(eventId, input.path);
  } catch (err) {
    // Confirmed before: the pending file has already moved on.
    if (await albumUploadConfirmed(eventId, id)) return { id };
    throw err;
  }
  const { error } = await insertAlbumFile({
    id,
    eventId,
    path: video.path,
    bytes: video.bytes,
    mime: video.mime,
    uploaderName: input.uploaderName?.trim().slice(0, 120) || null,
    uploaderDevice: input.uploaderDevice,
  });
  if (error) {
    // 23505: the row is already there. In R2 this is its file; in Supabase it
    // has its own, and this copy was a second upload to the same pending name.
    if (error.code === "23505" && isR2Path(video.path)) return { id };
    await removeObject(video.path);
    if (error.code === "23505") return { id };
    throw isQuotaRefusal(error) ? new Error(QUOTA_FULL_ERROR) : error;
  }
  return { id };
}
