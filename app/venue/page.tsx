import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { listRoomsWithSeatTotals, listTableTypes } from "@/lib/venue/rooms";
import { listMenuTemplatesWithItemCounts } from "@/lib/venue/menus";
import { getEventCounts, listEventsInRange, listEventsPage } from "@/lib/venue/events";
import { listReservationsForDate } from "@/lib/venue/reservations";
import { TABLE_RESERVATIONS_ENABLED } from "@/lib/venue/demo-scope";
import { listFixedElements, listRoomLayoutElements } from "@/lib/venue/floorplan";
import { peakConcurrentGuests } from "@/lib/venue/occupancy";
import { DashboardClient, type RoomLayout } from "@/components/venue/dashboard/DashboardClient";
import { addDaysToIso, localIsoDate, todayIn } from "@/lib/date";
import { continuationsByDate } from "@/lib/venue/calendar-lanes";

// This page has no client-side refetch mechanism of its own — every stat,
// list, and calendar dot is computed server-side on each render. Without
// this, Next.js's client Router Cache can serve a stale snapshot when
// staff navigate back to the dashboard (e.g. after creating an event on
// another page), showing yesterday's data until a hard reload. Forcing
// this route dynamic makes every visit re-render fresh, matching the fix
// already applied to the Room floor-plan page for the same underlying issue.
export const dynamic = "force-dynamic";

const MK_MONTHS = [
  "Јануари", "Февруари", "Март", "Април", "Мај", "Јуни",
  "Јули", "Август", "Септември", "Октомври", "Ноември", "Декември",
];


/**
 * Today's calendar date in Macedonia, regardless of what timezone the server
 * process itself runs in (e.g. a host defaulting to UTC). Without this, a
 * server clock even a couple of hours off from Europe/Skopje can disagree
 * with the venue's own "today" right around local midnight — an event
 * dated "today" wouldn't count in these stats until the server's clock
 * caught up. The rest of this page only ever reads calendar-day components
 * (year/month/date) off `now`, never the real instant, so a Date built from
 * Skopje's wall-clock date stays internally consistent for all of it.
 */
function skopjeToday(): Date {
  const [year, month, day] = todayIn().split("-").map(Number);
  return new Date(year, month - 1, day);
}

export default async function VenueHomePage() {
  const supabase = await createServerSupabaseClient();
  const venueId = await getCurrentVenueId(supabase);
  // No venue: the layout decides (none → /login, blocked → BlockedScreen); render nothing.
  if (!venueId) return null;

  const now = skopjeToday();
  const today = localIsoDate(now);

  // Monday-first week containing today.
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const nextMonthDate = new Date(now.getFullYear(), now.getMonth() + 1, 1);

  // Decision 1: only the days this page shows — this week, this month and
  // next (the mini calendars) — plus the next few events and the counts,
  // never "every event".
  // Yesterday too: an event past midnight still runs today.
  const windowFrom = [localIsoDate(weekStart), `${today.slice(0, 7)}-01`, addDaysToIso(today, -1)].sort()[0];
  const windowTo = localIsoDate(new Date(now.getFullYear(), now.getMonth() + 2, 0));
  const [rooms, menuTemplates, windowEvents, upcomingPage, counts, todayReservations] = await Promise.all([
    listRoomsWithSeatTotals(venueId, supabase),
    listMenuTemplatesWithItemCounts(venueId, supabase),
    listEventsInRange(venueId, windowFrom, windowTo, supabase),
    listEventsPage(venueId, { from: addDaysToIso(today, 1), activeOnly: true, offset: 0, limit: 4 }, supabase),
    getEventCounts(venueId, today, supabase),
    TABLE_RESERVATIONS_ENABLED ? listReservationsForDate(venueId, today, supabase) : Promise.resolve([]),
  ]);

  // Cancelled events stay on today's list (with their status) but in none of the numbers.
  const liveEvents = windowEvents.filter((e) => e.status !== "cancelled");
  const todayEvents = windowEvents.filter((e) => e.event_date === today);
  const todayLive = liveEvents.filter((e) => e.event_date === today);
  // Yesterday's events that end after midnight (lib/venue/calendar-lanes.ts), still on today's plan.
  const continuedEvents = (continuationsByDate(windowEvents).get(today) ?? []).filter((e) => e.status !== "cancelled");
  const upcomingEvents = upcomingPage.events;
  const weekCounts = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    const iso = localIsoDate(d);
    return { iso, count: liveEvents.filter((e) => e.event_date === iso).length };
  });

  // Each day-of-month's events (as their room ids), for the mini calendar's
  // room-colored dots — this month and next, shown side by side since each
  // grid is compact on its own.
  function eventDaysForMonthPrefix(prefix: string): Record<number, string[][]> {
    const days: Record<number, string[][]> = {};
    for (const e of liveEvents) {
      if (e.event_date.startsWith(prefix)) {
        const day = Number(e.event_date.slice(8, 10));
        (days[day] ??= []).push(e.room_ids);
      }
    }
    return days;
  }
  const monthPrefix = today.slice(0, 7);
  const monthEventDays = eventDaysForMonthPrefix(monthPrefix);

  const nextMonthPrefix = localIsoDate(nextMonthDate).slice(0, 7);
  const nextMonthEventDays = eventDaysForMonthPrefix(nextMonthPrefix);

  const totalCapacity = rooms.reduce((sum, r) => sum + r.seatTotal, 0);

  // Per-room floor-plan data for the dashboard's mini "Распоред на маси"
  // visualization — fetched for every room up front (venues have few rooms)
  // rather than refetched client-side each time the room tab switches.
  const roomLayouts: Record<string, RoomLayout> = Object.fromEntries(
    await Promise.all(
      rooms.map(async (room) => {
        const [fixedElements, layoutElements, tableTypes] = await Promise.all([
          listFixedElements(room.id, supabase),
          listRoomLayoutElements(room.id, supabase),
          listTableTypes(room.id, supabase),
        ]);
        return [room.id, { fixedElements, layoutElements, tableTypes }];
      })
    )
  );

  return (
    <DashboardClient
      today={today}
      rooms={rooms}
      roomLayouts={roomLayouts}
      menuTemplates={menuTemplates}
      todayEvents={todayEvents}
      continuedEvents={continuedEvents}
      todayReservations={todayReservations}
      upcomingEvents={upcomingEvents}
      weekCounts={weekCounts}
      monthEventDays={monthEventDays}
      monthLabel={`${MK_MONTHS[now.getMonth()]} ${now.getFullYear()}`}
      nextMonthEventDays={nextMonthEventDays}
      nextMonthLabel={`${MK_MONTHS[nextMonthDate.getMonth()]} ${nextMonthDate.getFullYear()}`}
      stats={{
        todayCount: todayLive.length,
        todayGuests: todayLive.reduce((s, e) => s + (e.guest_count_estimate ?? 0), 0),
        // Occupancy compares seats against the busiest moment, not the day's
        // total footfall — sequential events reuse the same seats.
        peakGuests: peakConcurrentGuests(todayEvents),
        inPreparation: todayEvents.filter((e) => e.status === "preparation").length,
        completedToday: todayEvents.filter((e) => e.status === "completed").length,
        upcomingCount: counts.upcoming_active,
        totalCapacity,
      }}
    />
  );
}
