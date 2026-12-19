import "server-only";
import { eventHasFeature } from "@/lib/entitlements/server";
import { getOrCreateAlbumToken, readAlbumToken } from "@/lib/media/album";
import { getRsvpWindow } from "@/lib/couple/rsvp-window";
import { lookupInvitationEvent } from "@/lib/couple/invitation-slug";

/**
 * The path guests scan to add photos ("/e/<token>"), or null when the
 * event's package has no album. A failed read is just "no QR": the
 * invitation works without it. The album is opened here only while the event
 * is still ahead: afterwards a missing one was deleted when its time ran out
 * (lib/media/retention.ts), and an old invitation must not bring it back.
 */
export async function getInvitationAlbumPath(slug: string): Promise<string | null> {
  const { data, error } = await lookupInvitationEvent(slug);
  if (error || !data) return null;
  const eventId = data.event_id as string;
  if (!(await eventHasFeature(eventId, "photo_album"))) return null;
  const { phase } = await getRsvpWindow(eventId);
  if (phase === "cancelled") return null;
  const token = phase === "after" ? await readAlbumToken(eventId) : await getOrCreateAlbumToken(eventId);
  return token ? `/e/${token}` : null;
}
