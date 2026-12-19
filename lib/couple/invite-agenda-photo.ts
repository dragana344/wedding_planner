import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { MEDIA_BUCKET } from "@/lib/media/storage";
import { programFor } from "@/lib/couple/invitation-program";
import { getInviteeByToken } from "@/lib/couple/rsvp";
import { isEventCancelled } from "@/lib/couple/rsvp-window";

// D4/D2: a guest sees an agenda item's photo only if they see the item itself
// (same rule as the programme: a personal link with an 'all_day' guest sees
// all, a 'restaurant_only' guest and the shared link only 'restaurant' items).
// The file stays in the private event-media bucket; each look gets a signed
// link that lives 60 seconds and is never stored.
const VIEW_SECONDS = 60;

/**
 * A 60-second link to the photo, or null for everything that must look like
 * "there is none": unknown invitation, a cancelled event, an item of another event, no photo,
 * or an item this viewer may not see.
 */
export async function inviteAgendaPhotoUrl(slug: string, itemId: string, guestToken: string | null): Promise<string | null> {
  const client = createServiceRoleClient();
  const { data: invitation, error } = await client.from("event_invitations").select("event_id").eq("public_slug", slug).maybeSingle();
  if (error) throw error;
  if (!invitation) return null;

  const { data: item, error: itemError } = await client
    .from("event_agenda_items")
    .select("photo_path, audience")
    .eq("id", itemId)
    .eq("event_id", invitation.event_id)
    .maybeSingle();
  if (itemError) throw itemError;
  if (!item?.photo_path || (await isEventCancelled(invitation.event_id))) return null;

  // Like the page: an unknown or foreign token is just the shared link; an unknown attendance sees less.
  const invitee = guestToken ? await getInviteeByToken(slug, guestToken) : null;
  const attendance = invitee ? (invitee.attendance ?? "restaurant_only") : null;
  const audience = item.audience === "restaurant" ? "restaurant" : "all_day";
  if (programFor([{ audience }], attendance).length === 0) return null;

  const { data, error: signError } = await client.storage.from(MEDIA_BUCKET).createSignedUrl(item.photo_path, VIEW_SECONDS);
  if (signError || !data) throw signError ?? new Error("Не успеа вчитувањето на фотографијата.");
  return data.signedUrl;
}
