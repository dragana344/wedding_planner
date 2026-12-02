import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/** Почетна's numbers that the summary does not carry: visible photos and
 * greetings (head counts, no signed links) and the rooms whose seating the
 * couple confirmed. */
export async function getHomeCounts(eventId: string): Promise<{ photoCount: number; greetingCount: number; confirmedRoomIds: string[] }> {
  const client = createServiceRoleClient();
  const [photos, greetings, event] = await Promise.all([
    client.from("event_photos").select("id", { count: "exact", head: true }).eq("event_id", eventId).is("hidden_at", null).like("mime", "image/%"),
    client.from("event_greetings").select("id", { count: "exact", head: true }).eq("event_id", eventId).is("hidden_at", null),
    client.from("events").select("seating_confirmed_at").eq("id", eventId).single(),
  ]);
  if (photos.error) throw photos.error;
  if (greetings.error) throw greetings.error;
  if (event.error) throw event.error;
  const confirmed = (event.data?.seating_confirmed_at ?? {}) as Record<string, string | null>;
  return {
    photoCount: photos.count ?? 0,
    greetingCount: greetings.count ?? 0,
    confirmedRoomIds: Object.keys(confirmed).filter((id) => Boolean(confirmed[id])),
  };
}
