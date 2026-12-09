import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { listVenueSupportTickets } from "@/lib/venue/support";
import { countVenueUnreadCoupleTickets } from "@/lib/support/venue-couple-tickets";
import { errorFields, log } from "@/lib/log";
import { SupportTicketPanel } from "@/components/support/SupportTicketPanel";
import { VenueCoupleTickets } from "@/components/support/VenueCoupleTickets";

export const dynamic = "force-dynamic";

export default async function SupportPage() {
  const supabase = await createServerSupabaseClient();
  const venueId = await getCurrentVenueId(supabase);

  // No venue: the layout decides (none → /login, blocked → BlockedScreen).
  if (!venueId) return null;

  // The couples' tickets themselves are manager only (VenueCoupleTickets
  // loads them with the elevation token); the page sends just how many are
  // new. A failed count only hides that number.
  const [tickets, unreadCoupleTickets] = await Promise.all([
    listVenueSupportTickets(venueId),
    countVenueUnreadCoupleTickets(venueId).catch((err) => {
      log("error", "venue_couple_tickets_count_failed", { venue_id: venueId, ...errorFields(err) });
      return 0;
    }),
  ]);

  return (
    <div className="wrap">
      <VenueCoupleTickets unreadCount={unreadCoupleTickets} />
      <SupportTicketPanel endpoint="/api/venue/support" initialTickets={tickets} />
    </div>
  );
}
