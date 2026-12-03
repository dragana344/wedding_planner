import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getReminder } from "@/lib/couple/reminders";

export interface HomeCounts {
  photoCount: number;
  greetingCount: number;
  coOrganizerCount: number;
  /** The RSVP reminder is scheduled (the default) or already sent. */
  reminderSet: boolean;
  confirmedRoomIds: string[];
}

export const EMPTY_HOME_COUNTS: HomeCounts = { photoCount: 0, greetingCount: 0, coOrganizerCount: 0, reminderSet: false, confirmedRoomIds: [] };

/** Почетна's numbers that the summary does not carry: visible photos and
 * greetings (head counts, no signed links), co-organizers, the reminder and
 * the rooms whose seating the couple confirmed. */
export async function getHomeCounts(eventId: string): Promise<HomeCounts> {
  const client = createServiceRoleClient();
  const [photos, greetings, coOrganizers, event, reminder] = await Promise.all([
    client.from("event_photos").select("id", { count: "exact", head: true }).eq("event_id", eventId).is("hidden_at", null).like("mime", "image/%"),
    client.from("event_greetings").select("id", { count: "exact", head: true }).eq("event_id", eventId).is("hidden_at", null),
    client.from("event_co_organizers").select("id", { count: "exact", head: true }).eq("event_id", eventId),
    client.from("events").select("seating_confirmed_at").eq("id", eventId).single(),
    getReminder(eventId),
  ]);
  if (photos.error) throw photos.error;
  if (greetings.error) throw greetings.error;
  if (coOrganizers.error) throw coOrganizers.error;
  if (event.error) throw event.error;
  const confirmed = (event.data?.seating_confirmed_at ?? {}) as Record<string, string | null>;
  return {
    photoCount: photos.count ?? 0,
    greetingCount: greetings.count ?? 0,
    coOrganizerCount: coOrganizers.count ?? 0,
    reminderSet: reminder.status !== "cancelled",
    confirmedRoomIds: Object.keys(confirmed).filter((id) => Boolean(confirmed[id])),
  };
}
