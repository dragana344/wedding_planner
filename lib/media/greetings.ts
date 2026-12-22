import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { selectAllPages } from "@/lib/list-bound";
import { QUOTA_FULL_ERROR, getStorageLimitBytes, isQuotaRefusal } from "@/lib/media/album";
import { acceptVideo } from "@/lib/media/videos";
import { removeObject, signedViewUrls } from "@/lib/media/storage";
import { ALBUM_PREFIX, isR2Path } from "@/lib/media/r2";
import { INVALID_MEDIA_UPLOAD_ERROR, pendingUploadId } from "@/lib/media/photos";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";

// Guests' greetings (C2, C7): a message, and optionally a short video that goes
// through the same signed-upload + confirm path as album videos. Since 0151
// they are sent from the invitation and belong to a guest (guestId); older
// ones from the QR page carry only the name the guest typed.

export { createVideoUpload, VIDEO_TOO_LARGE_ERROR, UNSUPPORTED_VIDEO_ERROR } from "@/lib/media/videos";

export type Greeting = {
  id: string;
  guestId: string | null;
  firstName: string;
  lastName: string;
  message: string;
  videoUrl: string | null;
  hidden: boolean;
  createdAt: string;
};

export const NAME_REQUIRED_ERROR = "Внесете име и презиме.";
export const MESSAGE_REQUIRED_ERROR = "Напишете порака.";

const SIGNED_VIEW_SECONDS = 60 * 60;

export async function createGreeting(
  eventId: string,
  input: {
    firstName: string;
    lastName: string;
    message: string;
    videoPath?: string | null;
    guestId?: string | null;
    /** A greeting sent right after an answer that waits for the couple (0180). */
    rsvpAnswerId?: string | null;
  },
): Promise<{ id: string }> {
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const message = input.message.trim();
  // A guest's own greeting takes their name from the guest list (or their
  // answer), which may be one word; the album's QR form asks for both names.
  if (!firstName || (!lastName && !input.guestId && !input.rsvpAnswerId)) throw new Error(NAME_REQUIRED_ERROR);
  if (!message) throw new Error(MESSAGE_REQUIRED_ERROR);

  if (input.videoPath && isR2Path(input.videoPath)) await refuseUsedUpload(eventId, input.videoPath);
  const video = input.videoPath ? await acceptVideo(eventId, input.videoPath, "greetings") : null;
  // The video's space is checked again as the row goes in (0238), like the album's files.
  const { data, error } = await createServiceRoleClient().rpc("add_event_greeting", {
    p_event_id: eventId,
    p_guest_id: input.guestId ?? null,
    p_rsvp_answer_id: input.rsvpAnswerId ?? null,
    p_first_name: firstName,
    p_last_name: lastName,
    p_message: message,
    p_video_path: video?.path ?? null,
    p_video_bytes: video?.bytes ?? null,
    p_limit: video ? await getStorageLimitBytes(eventId) : null,
  });
  if (error) {
    // 23505 in R2: the same video sent twice; the file belongs to the greeting already there.
    if (video && !(error.code === "23505" && isR2Path(video.path))) await removeObject(video.path);
    throw isQuotaRefusal(error) ? new Error(QUOTA_FULL_ERROR) : error;
  }
  return { id: data as string };
}

/**
 * An R2 link can be used again until it expires: a new file sent to it must
 * not replace the video of a greeting that is already there.
 */
async function refuseUsedUpload(eventId: string, pendingPath: string): Promise<void> {
  const id = pendingUploadId(eventId, pendingPath);
  if (!id) throw new Error(INVALID_MEDIA_UPLOAD_ERROR);
  const { data, error } = await createServiceRoleClient()
    .from("event_greetings")
    .select("id")
    .eq("event_id", eventId)
    .like("video_path", `${ALBUM_PREFIX}${eventId}/greetings/${id}.%`)
    .limit(1);
  if (error) throw error;
  if (data.length > 0) throw new Error(INVALID_MEDIA_UPLOAD_ERROR);
}

/** The couple's greetings, newest first, with signed video links valid for an hour. */
export async function listGreetings(eventId: string, opts: { includeHidden?: boolean } = {}): Promise<Greeting[]> {
  const client = createServiceRoleClient();
  // Read oldest first and turned around: a greeting that arrives between two
  // pages lands at the end, instead of moving the rest one place down.
  const rows = (
    await selectAllPages((from, to) => {
      const query = client
        .from("event_greetings")
        .select("id, guest_id, first_name, last_name, message, video_path, hidden_at, created_at")
        .eq("event_id", eventId)
        .order("created_at")
        .order("id")
        .range(from, to);
      return opts.includeHidden ? query : query.is("hidden_at", null);
    }, "event_greetings")
  ).reverse();

  const videoPaths = rows.map((r) => r.video_path).filter((p): p is string => !!p);
  const urls = await signedViewUrls(videoPaths, SIGNED_VIEW_SECONDS);

  return rows.map((r) => ({
    id: r.id,
    guestId: r.guest_id,
    firstName: r.first_name,
    lastName: r.last_name,
    message: r.message,
    videoUrl: r.video_path ? (urls.get(r.video_path) ?? null) : null,
    hidden: r.hidden_at !== null,
    createdAt: r.created_at,
  }));
}

export async function setGreetingHidden(eventId: string, id: string, hidden: boolean): Promise<void> {
  const { error } = await createServiceRoleClient()
    .from("event_greetings")
    .update({ hidden_at: hidden ? new Date().toISOString() : null })
    .eq("event_id", eventId)
    .eq("id", id);
  if (error) throw error;
}

/** Deletes the greeting; the 0080 trigger queues its video, drained right away. */
export async function deleteGreeting(eventId: string, id: string): Promise<void> {
  const { error } = await createServiceRoleClient().from("event_greetings").delete().eq("event_id", eventId).eq("id", id);
  if (error) throw error;
  await drainStorageCleanupQueue().catch(() => {});
}

/** One greeting's video for the couple's single download; null when the id is not this event's or it has no video. */
export async function getGreetingVideo(
  eventId: string,
  id: string,
): Promise<{ path: string; firstName: string; lastName: string; extension: string } | null> {
  const { data, error } = await createServiceRoleClient()
    .from("event_greetings")
    .select("first_name, last_name, video_path")
    .eq("event_id", eventId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data?.video_path) return null;
  const path = data.video_path as string;
  return { path, firstName: data.first_name, lastName: data.last_name, extension: path.slice(path.lastIndexOf(".") + 1) };
}

/** Content type of a stored greeting video, from its extension (the upload sniffed it). */
export function videoContentType(extension: string): string {
  return ({ mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" } as Record<string, string>)[extension.toLowerCase()] ?? "application/octet-stream";
}
