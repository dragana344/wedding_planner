import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createOrganizer, setSharedLoginRetiredForVenue } from "@/lib/couple/organizers";
import { deleteEvent, type NewEventOrganizer } from "@/lib/venue/events";
import { errorFields, log } from "@/lib/log";

// 0217/0220: a new event is created with a throwaway shared login (createEvent
// in lib/venue/events.ts); this makes the event's real logins, the organizers,
// and retires the throwaway one. Server-only: it uses the service-role client.

export const ORGANIZERS_FAILED_ERROR = "Организаторите не можеа да се зачуваат, па настанот не е креиран. Обидете се повторно.";

/**
 * Creates the organizers (1 or 2, already validated by createEvent's
 * validateNewEventOrganizers) and retires the throwaway shared login. If any
 * step fails the whole event is taken away again, so there is never a
 * half-made event nobody can sign in to.
 */
export async function finishEventOrganizers(
  eventId: string,
  venueId: string,
  organizers: NewEventOrganizer[],
  managerName: string | null,
  client: SupabaseClient,
): Promise<void> {
  try {
    for (const organizer of organizers) await createOrganizer(eventId, organizer, managerName);
    await setSharedLoginRetiredForVenue(eventId, true, managerName);
  } catch (err) {
    await deleteEvent(eventId, venueId, client, managerName).catch((cleanupError) =>
      log("error", "event cleanup after organizer failure failed", { eventId, ...errorFields(cleanupError) }),
    );
    log("error", "creating the organizers failed", { eventId, ...errorFields(err) });
    throw err instanceof Error && /[А-Яа-я]/.test(err.message) ? err : new Error(ORGANIZERS_FAILED_ERROR);
  }
}
