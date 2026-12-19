import { addDaysToIso } from "@/lib/date";
import type { HourOccupancy } from "@/lib/venue/occupancy";

// Which time the new-reservation window offers first. Pure: `now` is the
// venue's wall clock, "YYYY-MM-DDTHH:MM" (nowLocalIn).

/** Nothing is offered before this hour (it can still be typed). */
const OPENING_HOUR = 11;
/** Guests already at the door are booked a few minutes late; that is not "the past". */
const LATE_MINUTES = 30;

const hhmm = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** The next full hour today, from 11:00 on; after 23:00, tomorrow at 11:00. */
export function firstReservationSlot(now: string): { date: string; time: string } {
  const date = now.slice(0, 10);
  const hour = Number(now.slice(11, 13)) + (now.slice(14, 16) === "00" ? 0 : 1);
  if (hour > 23) return { date: addDaysToIso(date, 1), time: hhmm(OPENING_HOUR) };
  return { date, time: hhmm(Math.max(hour, OPENING_HOUR)) };
}

/** The first hour from `time` on with a free table; null when the rest of the day is full. */
export function nextFreeHour(time: string, hourly: HourOccupancy[]): string | null {
  const from = Number(time.slice(0, 2));
  for (const h of hourly) {
    if (h.hour >= from && h.reservedTables < h.totalTables) return h.hour === from ? time : hhmm(h.hour);
  }
  return null;
}

/** Whether a booking would start more than half an hour ago. */
export function isPastSlot(date: string, time: string, now: string): boolean {
  if (date !== now.slice(0, 10)) return date < now.slice(0, 10);
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return minutes(time) + LATE_MINUTES < minutes(now.slice(11, 16));
}
