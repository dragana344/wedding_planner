import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { listRoomsWithSeatTotals } from "@/lib/venue/rooms";
import { listEventsInRange, listEventsPage } from "@/lib/venue/events";
import { monthRange } from "@/lib/venue/event-windows";
import { addDaysToIso, todayIn } from "@/lib/date";
import { WeekCalendarClient } from "@/components/venue/dashboard/WeekCalendarClient";

// Matches the dashboard's fix for the same stale-Router-Cache class of bug —
// staff switching weeks/filters expects fresh data on every visit.
export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const supabase = await createServerSupabaseClient();
  const venueId = await getCurrentVenueId(supabase);
  // No venue: the layout decides (none → /login, blocked → BlockedScreen); render nothing.
  if (!venueId) return null;

  // Decision 1: only the whole months around today (two weeks either side);
  // the calendar fetches other months as staff move to them.
  const today = todayIn();
  const loadedRange = {
    from: monthRange(addDaysToIso(today, -14).slice(0, 7)).from,
    to: monthRange(addDaysToIso(today, 14).slice(0, 7)).to,
  };
  const [rooms, events, upcoming] = await Promise.all([
    // Archived halls too (0190): past events in them keep their hall.
    listRoomsWithSeatTotals(venueId, supabase, { includeArchived: true }),
    listEventsInRange(venueId, loadedRange.from, loadedRange.to, supabase),
    listEventsPage(venueId, { from: today, activeOnly: true, offset: 0, limit: 50 }, supabase),
  ]);

  const totalCapacity = rooms.filter((r) => !r.archived_at).reduce((sum, r) => sum + r.seatTotal, 0);

  return (
    <WeekCalendarClient rooms={rooms} events={events} loadedRange={loadedRange} upcoming={upcoming.events} totalCapacity={totalCapacity} />
  );
}
