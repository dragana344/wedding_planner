import { addDaysToIso } from "@/lib/date";

// The date windows of the Настани list's views and counts, from the venue's
// "today" (todayIn). Shared by the routes (which query them) and the screen
// (which labels them), so both always mean the same days.

export type EventListView = "upcoming" | "today" | "week" | "month" | "past";

export const EVENT_LIST_VIEWS: EventListView[] = ["upcoming", "today", "week", "month", "past"];

/** Rows per page of the Настани list ("Прикажи повеќе" loads the next). */
export const EVENT_PAGE_SIZE = 50;

/** The week ends on Sunday (Monday-first, like the calendar); the month on its last day. */
export function eventWindows(today: string): { weekEnd: string; monthEnd: string } {
  const [y, m, d] = today.split("-").map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return {
    weekEnd: addDaysToIso(today, 6 - dow),
    monthEnd: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10),
  };
}

/**
 * Which events a view lists and in what order: from today on nearest first,
 * or (Поминати) before today, newest first.
 */
export function viewQuery(view: EventListView, today: string): { from?: string; to?: string; before?: string; order: "asc" | "desc" } {
  const { weekEnd, monthEnd } = eventWindows(today);
  switch (view) {
    case "today":
      return { from: today, to: today, order: "asc" };
    case "week":
      return { from: today, to: weekEnd, order: "asc" };
    case "month":
      return { from: today, to: monthEnd, order: "asc" };
    case "past":
      return { before: today, order: "desc" };
    default:
      return { from: today, order: "asc" };
  }
}

export interface EventCounts {
  total: number;
  /** Per view: how many events the list holds (every status). */
  upcoming_list: number;
  today_list: number;
  week_list: number;
  month_list: number;
  past_list: number;
  /** Every status, after today (the dashboard's "upcoming"). */
  after_today: number;
  /** Not cancelled: the tiles. */
  upcoming_active: number;
  today_active: number;
  month_active: number;
  guests_active: number;
}

/** The calendar loads whole months: every "YYYY-MM" from `from`'s month to `to`'s. */
export function monthsCovering(from: string, to: string): string[] {
  const months: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const last = to.slice(0, 7);
  for (let guard = 0; guard < 60; guard++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > last) break;
    months.push(key);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return months;
}

/** "2026-02" → its first and last day. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
