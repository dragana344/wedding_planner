import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { loadNotificationsView } from "@/lib/venue/notifications-view";
import type { NotificationsSearchParams } from "@/lib/venue/notifications-filters";
import { todayIn } from "@/lib/date";
import { NotificationsScreen } from "@/components/venue/dashboard/NotificationsScreen";

export const dynamic = "force-dynamic";

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<NotificationsSearchParams> }) {
  const supabase = await createServerSupabaseClient();
  const venueId = await getCurrentVenueId(supabase);
  // No venue: the layout decides (none → /login, blocked → BlockedScreen); render nothing.
  if (!venueId) return null;

  // Rendered for the shared staff login: without the managers' names.
  // NotificationsScreen asks for them once a manager signs in.
  const view = await loadNotificationsView(supabase, venueId, await searchParams, { managerNames: false });
  return (
    <div className="wrap">
      <NotificationsScreen view={view} today={todayIn()} />
    </div>
  );
}
