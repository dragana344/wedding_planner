// Calendar dates as the venue sees them (REL-006). `toISOString()` is always
// the UTC date: between local midnight and 01:00/02:00 in Skopje it is still
// "yesterday". Everything that means "today" goes through here.

export const VENUE_TIME_ZONE = "Europe/Skopje";

/** Today's date ("YYYY-MM-DD") in the given time zone, whatever zone this code runs in. */
export function todayIn(timeZone: string = VENUE_TIME_ZONE, now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Milliseconds until the next midnight in the given time zone (at least one
 * second), for a screen that must notice the date change while it stays open.
 */
export function msUntilNextMidnightIn(timeZone: string = VENUE_TIME_ZONE, now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const elapsed = ((part("hour") * 60 + part("minute")) * 60 + part("second")) * 1000 + now.getMilliseconds();
  return Math.max(1000, 24 * 60 * 60 * 1000 - elapsed);
}

/** The wall clock ("YYYY-MM-DDTHH:MM") in the given time zone, whatever zone this code runs in. */
export function nowLocalIn(timeZone: string = VENUE_TIME_ZONE, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${todayIn(timeZone, now)}T${part("hour")}:${part("minute")}`;
}

/** "2026-11-30" + 1 → "2026-12-01": calendar arithmetic on an ISO date, time-zone free. */
export function addDaysToIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" of a Date's own calendar fields (no conversion to UTC). */
export function localIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const MK_MONTHS = ["јануари", "февруари", "март", "април", "мај", "јуни", "јули", "август", "септември", "октомври", "ноември", "декември"];
const MK_WEEKDAYS = ["недела", "понеделник", "вторник", "среда", "четврток", "петок", "сабота"];

/** "2026-11-14" → "14 ноември 2026" (or "14 ноември"). Anything that is not an ISO date comes back unchanged. */
export function formatMkDate(isoDate: string, show: { year?: boolean } = {}): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const month = MK_MONTHS[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month}${show.year === false ? "" : ` ${match[1]}`}` : isoDate;
}

/**
 * "2026-10-18" → "сабота, 18 октомври 2026". The weekday is a fixed
 * property of the calendar date (not "now"), so `Date.UTC` is safe here —
 * unlike `todayIn`, there's no local-midnight ambiguity to avoid.
 */
export function formatMkDateWithWeekday(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const weekday = MK_WEEKDAYS[new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay()];
  return `${weekday}, ${formatMkDate(isoDate)}`;
}

/**
 * An instant as people in the venue's time zone read it: "5.10.2026",
 * "5.10 13:40" or "5.10.2026 13:40". Built from the formatter's numeric
 * parts rather than its finished string, because Node and browsers print
 * mk-MK differently ("5.10.2026 г." vs "05.10.2026"), and a client component
 * rendered on the server must produce the same text in both.
 */
export function formatVenueDateTime(iso: string, show: { year?: boolean; time?: boolean } = {}): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: VENUE_TIME_ZONE,
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = `${Number(part("day"))}.${Number(part("month"))}${show.year === false ? "" : `.${part("year")}`}`;
  return show.time ? `${day} ${part("hour")}:${part("minute")}` : day;
}

/** An instant as the venue's calendar date, zero-padded: "14.06.2026". */
export function formatVenueDatePadded(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { timeZone: VENUE_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" })
    .format(date)
    .replace(/\//g, ".");
}

/** "2027-03-28T01:30:00Z" → "28.3.2027 г., 03:30:00": an instant on the Skopje wall clock, 24 h (the admin pages). */
export function formatSkopjeDateTime(iso: string): string {
  return new Date(iso).toLocaleString("mk-MK", { timeZone: VENUE_TIME_ZONE, hourCycle: "h23" });
}

/** "2027-02-31" passes the YYYY-MM-DD pattern but is no day (Postgres would refuse it). */
export function isCalendarDate(value: string): boolean {
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Europe/Skopje's UTC offset (minutes) at the instant `probe` names. Used to
 * convert a Skopje wall-clock date+time into a UTC instant below: format
 * `probe` in the target zone, then compare the resulting wall-clock digits
 * back against `probe` itself (the standard formatToParts round-trip for
 * getting a zone's offset with no timezone library).
 */
function skopjeOffsetMinutesAt(probe: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VENUE_TIME_ZONE,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(probe);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  // Some engines format local midnight as hour "24" rather than "00" with
  // hour12: false; normalize so Date.UTC below doesn't roll to the wrong day.
  const hour = map.hour === "24" ? "00" : map.hour;
  const asUtc = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), Number(hour), Number(map.minute), Number(map.second));
  return Math.round((asUtc - probe.getTime()) / 60_000);
}

/**
 * Converts a Skopje wall-clock date + time-of-day ("18:00", "18:00:00",
 * "23:59:59.999") into a UTC ISO instant.
 * Probes the offset at a *naive* UTC guess (the date/time digits read as if
 * they were already UTC) rather than at a fixed hour: Europe's DST
 * transitions happen at 01:00-03:00 local, so start-of-day (00:00:00) and
 * end-of-day (23:59:59.999) of the same calendar date can actually sit on
 * opposite sides of a transition — a single fixed probe hour (e.g. noon)
 * would get one of the two wrong on transition day. The naive guess can
 * itself land within ~1-2h of a transition boundary in the rare case the
 * probed date *is* the transition day, which is the same known limitation
 * every offset-probing implementation without a full tz database has.
 */
export function skopjeWallClockToUtcIso(dateStr: string, time: string): string {
  const naiveUtcMs = Date.parse(`${dateStr}T${time}Z`);
  const offsetMin = skopjeOffsetMinutesAt(new Date(naiveUtcMs));
  return new Date(naiveUtcMs - offsetMin * 60_000).toISOString();
}
