import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { getEventCounts, getEventDetail, listEventsPage } from "@/lib/venue/events";
import { listRooms } from "@/lib/venue/rooms";
import { listMenuTemplatesWithItems } from "@/lib/venue/menus";
import { EVENT_PAGE_SIZE, viewQuery, type EventListView } from "@/lib/venue/event-windows";
import { todayIn } from "@/lib/date";
import { errorFields, log } from "@/lib/log";
import { EventsClient } from "@/components/venue/dashboard/EventsClient";

// Same stale-Router-Cache fix as /venue/reservations.
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `?filter=` as a view; the old "all"/"done" links land on Претстојни/Поминати. */
function viewOf(filter: string | undefined): EventListView {
  if (filter === "today" || filter === "week" || filter === "month" || filter === "past") return filter;
  if (filter === "done") return "past";
  return "upcoming";
}

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; event?: string }>;
}) {
  const { filter, event } = await searchParams;
  const initialFilter = viewOf(filter);

  const supabase = await createServerSupabaseClient();
  const venueId = await getCurrentVenueId(supabase);
  // No venue: the layout decides (none → /login, blocked → BlockedScreen); render nothing.
  if (!venueId) return null;

  const today = todayIn();
  // Decision 1: the first page of the chosen view, never "every event".
  const [page, counts, rooms, menuTemplates] = await Promise.all([
    listEventsPage(venueId, { ...viewQuery(initialFilter, today), offset: 0, limit: EVENT_PAGE_SIZE }, supabase),
    // The tiles are only numbers: the list still works if they fail.
    getEventCounts(venueId, today, supabase).catch((err) => {
      log("error", "venue_event_counts failed", { venueId, ...errorFields(err) });
      return null;
    }),
    listRooms(venueId, supabase),
    listMenuTemplatesWithItems(venueId, supabase),
  ]);
  // `?event=` (Известувања, the calendar) may name an event on no loaded page.
  const openEvent =
    event && UUID.test(event) && !page.events.some((e) => e.id === event) ? await getEventDetail(venueId, event, supabase) : null;

  return (
    <EventsClient
      venueId={venueId}
      initialEvents={page.events}
      initialHasMore={page.hasMore}
      initialCounts={counts}
      initialOpenEvent={openEvent}
      rooms={rooms}
      menuTemplates={menuTemplates}
      initialFilter={initialFilter}
      initialEventId={event}
    />
  );
}
