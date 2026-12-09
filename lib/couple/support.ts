import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { insertTicket, listRequesterTickets, type SupportTicket, type SupportTicketInput } from "@/lib/support/tickets";

// The couple dashboard's support tickets. eventId always comes from the
// couple's session, never from the client. The ticket's venue_id is resolved
// here from the event: decision 7 (0206) routes it to that venue first — it
// stays out of the admin's queue (awaiting_admin false) until the venue
// forwards it, though the admin inbox still lists it. The shared requester
// logic (threads, replies) lives in lib/support/tickets.ts.

export async function submitCoupleSupportTicket(eventId: string, input: SupportTicketInput): Promise<SupportTicket> {
  const { data: event, error } = await createServiceRoleClient().from("events").select("venue_id").eq("id", eventId).single();
  if (error) throw error;
  // Only the venue's managers read couples' tickets (manager sign-in). A
  // venue with no manager login could never answer: the ticket goes
  // straight to the admin instead.
  const { count, error: managersError } = await createServiceRoleClient()
    .from("venue_managers")
    .select("id", { count: "exact", head: true })
    .eq("venue_id", event.venue_id);
  if (managersError) throw managersError;
  const toVenue = (count ?? 0) > 0;
  return insertTicket({
    venue_id: event.venue_id,
    event_id: eventId,
    submitted_by: "couple",
    routed_to: toVenue ? "venue" : "admin",
    awaiting_admin: !toVenue,
    venue_unread: toVenue,
    ...input,
  });
}

export function listCoupleSupportTickets(eventId: string): Promise<SupportTicket[]> {
  return listRequesterTickets({ eventId });
}
