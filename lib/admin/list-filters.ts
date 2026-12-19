import { isCalendarDate } from "@/lib/date";
import { isUuid } from "@/lib/uuid";

// What the admin's Локали and Настани lists accept from the address bar. A
// value Postgres would refuse (an id that is no uuid, 30 February) is dropped,
// like in lib/admin/audit-filters.ts, so a mistyped link shows the unfiltered
// list instead of an error page.

export type RawParams = Record<string, string | string[] | undefined>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EVENT_STATUSES = new Set(["preparation", "confirmed", "in_progress", "completed", "cancelled"]);

/** The first value of a parameter, trimmed, without control characters (Postgres refuses a NUL byte). */
export function firstParam(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const clean = raw?.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 200);
  return clean || undefined;
}

/** "YYYY-MM-DD" that is a real day, else undefined. */
export function dateParam(value: string | string[] | undefined): string | undefined {
  const v = firstParam(value);
  // Year 0000 parses in JavaScript, but Postgres has no such year.
  return v && ISO_DATE.test(v) && !v.startsWith("0000") && isCalendarDate(v) ? v : undefined;
}

const uuidParam = (value: string | string[] | undefined) => {
  const v = firstParam(value);
  return v && isUuid(v) ? v : undefined;
};

export function parseVenueFilters(params: RawParams): { q?: string; planId?: string } {
  return { q: firstParam(params.q), planId: uuidParam(params.plan) };
}

export function parseEventFilters(params: RawParams): { venueId?: string; from?: string; to?: string; status?: string } {
  const status = firstParam(params.status);
  return {
    venueId: uuidParam(params.venue),
    from: dateParam(params.from),
    to: dateParam(params.to),
    status: status && EVENT_STATUSES.has(status) ? status : undefined,
  };
}
