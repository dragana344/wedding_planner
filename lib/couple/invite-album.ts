import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { eventHasFeature } from "@/lib/entitlements/server";
import { getOrCreateAlbumToken } from "@/lib/media/album";

/**
 * The path guests scan to add photos ("/e/<token>"), or null when the
 * event's package has no album. A failed read is just "no QR": the
 * invitation works without it.
 */
export async function getInvitationAlbumPath(slug: string): Promise<string | null> {
  const { data, error } = await createServiceRoleClient().from("event_invitations").select("event_id").eq("public_slug", slug).maybeSingle();
  if (error || !data) return null;
  const eventId = data.event_id as string;
  if (!(await eventHasFeature(eventId, "photo_album"))) return null;
  return `/e/${await getOrCreateAlbumToken(eventId)}`;
}
