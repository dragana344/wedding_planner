import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { listVenueSupportTickets } from "@/lib/venue/support";
import { countVenueUnreadCoupleTickets } from "@/lib/support/venue-couple-tickets";
import { errorFields, log } from "@/lib/log";
import { venueOwnerName } from "@/lib/venue/onboarding";
import { VenueOwnTickets } from "@/components/support/VenueOwnTickets";
import { VenueCoupleTickets } from "@/components/support/VenueCoupleTickets";

export const dynamic = "force-dynamic";

export default async function SupportPage() {
  const supabase = await createServerSupabaseClient();
  const venueId = await getCurrentVenueId(supabase);

  // No venue: the layout decides (none → /login, blocked → BlockedScreen).
  if (!venueId) return null;

  // The couples' tickets themselves are manager only (VenueCoupleTickets
  // loads them with the elevation token); the page sends just how many are
  // new. A failed count only hides that number. The venue's own tickets are
  // the manager's too (VenueOwnTickets), except where no manager login exists.
  const [tickets, unreadCoupleTickets] = await Promise.all([
    venueOwnerName(venueId).then((owner) => (owner === null ? listVenueSupportTickets(venueId) : null)),
    countVenueUnreadCoupleTickets(venueId).catch((err) => {
      log("error", "venue_couple_tickets_count_failed", { venue_id: venueId, ...errorFields(err) });
      return 0;
    }),
  ]);

  return (
    <div className="wrap">
      <VenueCoupleTickets unreadCount={unreadCoupleTickets} />
      <VenueOwnTickets openTickets={tickets} />
    </div>
  );
}
