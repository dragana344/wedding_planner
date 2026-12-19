// Pure filter parsing for the admin audit log page (task 4.2). No DB, no
// "server-only" — this is deliberately exercised directly from a unit test
// (tests/lib/pure/audit-filters.test.ts) with no Supabase mocking. It turns
// untrusted query-string values into a validated filter object: anything
// that fails validation is *dropped* rather than passed through, so a
// mistyped or crafted /admin/audit URL can never reach Postgres as e.g.
// `eq("venue_id", "not-a-uuid")` (which errors — `invalid input syntax for
// type uuid` — surfacing as a 500), `gte("occurred_at", "2028-02-30")`
// (`date/time field value out of range`, also a 500), or an absurdly large
// `page` turning into a huge `.range()` offset. It silently behaves like
// "no filter"/"page 0" instead.
//
// `from`/`to`'s Skopje day-boundary conversion lives in the separate
// `startOfDaySkopjeIso`/`endOfDaySkopjeIso` exports rather than inside
// AuditFilters.from/.to themselves: the page needs the *original*
// "YYYY-MM-DD" string twice — once for the <input type="date"> defaultValue,
// and once to round-trip through the "Следна"/"Претходна" pager links — and
// re-parsing an already-converted ISO instant (e.g.
// "2028-01-01T22:59:59.999Z") back through this same validator would fail
// the YYYY-MM-DD shape check and silently drop the filter on the next page.
// Keeping AuditFilters.from/.to as the plain validated date avoids that
// footgun; the page calls startOfDaySkopjeIso/endOfDaySkopjeIso only at the
// point it builds the listAudit() args.
import { skopjeWallClockToUtcIso } from "@/lib/date";
import { isUuid } from "@/lib/uuid";

export type AuditSearchParams = Partial<Record<"venue" | "event" | "action" | "actor" | "from" | "to" | "page", string>>;

export type AuditFilters = {
  venueId?: string;
  eventId?: string;
  action?: string;
  actorType?: string;
  from?: string;
  to?: string;
  page: number;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ACTOR_TYPES = new Set(["admin", "staff", "couple", "guest", "system"]);
const ACTION_MAX_LENGTH = 100;
// A crafted `?page=999999999999999999999` would otherwise turn into a huge
// `.range()` offset (page * 50) passed straight to Postgrest/Postgres. Six
// digits (max 999999) comfortably covers any real audit_log page count
// while staying far below float-precision or query-cost concerns; longer
// falls back to page 0 rather than being clamped, matching how every other
// invalid value here is handled.
const PAGE_RE = /^\d{1,6}$/;

function str(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

// Rejects both malformed strings ("2028-2-3") and impossible calendar
// dates ("2028-02-30") — Date.UTC silently rolls the latter over into March,
// so the round-trip through getUTC*() catches it.
export function isValidCalendarDate(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseAuditFilters(searchParams: AuditSearchParams): AuditFilters {
  const venue = str(searchParams.venue);
  const event = str(searchParams.event);
  const actor = str(searchParams.actor);
  const action = str(searchParams.action);
  const from = str(searchParams.from);
  const to = str(searchParams.to);
  const pageRaw = str(searchParams.page);
  return {
    venueId: venue && isUuid(venue) ? venue : undefined,
    eventId: event && isUuid(event) ? event : undefined,
    action: action && action.length <= ACTION_MAX_LENGTH ? action : undefined,
    actorType: actor && ACTOR_TYPES.has(actor) ? actor : undefined,
    from: from && isValidCalendarDate(from) ? from : undefined,
    to: to && isValidCalendarDate(to) ? to : undefined,
    page: pageRaw && PAGE_RE.test(pageRaw) ? Number(pageRaw) : 0,
  };
}

/**
 * Start-of-day (00:00:00.000) for a "YYYY-MM-DD" date as seen in
 * Europe/Skopje, returned as a UTC ISO instant — what listAudit's `from`
 * filter (a `gte` on the timestamptz occurred_at column) needs so a
 * Skopje-local day boundary isn't parsed by Postgres as UTC midnight
 * instead (which would clip the first 1-2 hours of the intended day).
 */
export function startOfDaySkopjeIso(dateStr: string): string {
  return skopjeWallClockToUtcIso(dateStr, "00:00:00.000");
}

/**
 * Inclusive end-of-day (23:59:59.999) for a "YYYY-MM-DD" date as seen in
 * Europe/Skopje, returned as a UTC ISO instant — what listAudit's `to`
 * filter (an `lte` on the timestamptz occurred_at column) needs to actually
 * cover the whole Skopje calendar day instead of being parsed by Postgres
 * as UTC midnight.
 */
export function endOfDaySkopjeIso(dateStr: string): string {
  return skopjeWallClockToUtcIso(dateStr, "23:59:59.999");
}
