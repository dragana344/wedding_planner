import { VENUE_TIME_ZONE, addDaysToIso, nowLocalIn } from "@/lib/date";

// Decision 4: "after the event" counts from its END, the same span the
// space rules use (0186's event_span): an end at or before the start runs
// into the next day, and no end time means the end of that day. Pure, so
// the routes and the screens agree.

export interface EventTimes {
  event_date: string;
  start_time: string | null;
  end_time: string | null;
}

/** Decision (0191): an event has both times; the database refuses a create
 * or a move (date, hours, halls) without them, with these same messages. */
export const EVENT_START_REQUIRED_ERROR = "Внесете почеток на настанот.";
export const EVENT_END_REQUIRED_ERROR = "Внесете крај на настанот.";

/** An end at or before the start is the next day's ("HH:MM" or "HH:MM:SS", both set). */
export function endsNextDay(start: string | null | undefined, end: string | null | undefined): boolean {
  if (!start || !end) return false;
  return end.slice(0, 5) <= start.slice(0, 5);
}

/** When the event ends, as the venue's wall clock: "YYYY-MM-DDTHH:MM". */
export function eventEndLocal(e: EventTimes): string {
  const start = e.start_time?.slice(0, 5) ?? "00:00";
  const end = e.end_time?.slice(0, 5) ?? null;
  if (end === null) return `${addDaysToIso(e.event_date, 1)}T00:00`;
  if (end <= start) return `${addDaysToIso(e.event_date, 1)}T${end}`;
  return `${e.event_date}T${end}`;
}

/** Whether the event is over (Skopje time). A party ending 03:00 the next day is still on at 01:00. */
export function hasEventEnded(e: EventTimes, now: Date = new Date()): boolean {
  return nowLocalIn(VENUE_TIME_ZONE, now) >= eventEndLocal(e);
}
