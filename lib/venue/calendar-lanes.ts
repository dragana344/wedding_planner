/** One event's place in a day column when events overlap in time. */
export type Lane = { lane: number; lanes: number };

/**
 * Splits a day's events into side-by-side lanes so overlapping events sit
 * in thinner columns next to each other instead of on top of each other.
 * Events that overlap (directly or through a chain) form one group; every
 * event in a group gets the same number of lanes, and each takes the first
 * lane that is free at its start. Events that touch end-to-start don't
 * overlap. Pure, so it is testable without layout.
 */
export function assignLanes<T>(events: T[], range: (e: T) => { start: number; end: number }): Map<T, Lane> {
  const sorted = events
    .map((e) => ({ e, ...range(e) }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const result = new Map<T, Lane>();
  let group: { e: T; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;

  function closeGroup() {
    for (const g of group) result.set(g.e, { lane: g.lane, lanes: laneEnds.length });
    group = [];
    laneEnds = [];
  }

  for (const item of sorted) {
    if (item.start >= groupEnd) closeGroup();
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[lane] = item.end;
    }
    group.push({ e: item.e, lane });
    groupEnd = Math.max(groupEnd, item.end);
  }
  closeGroup();
  return result;
}

type DatedTimes = { event_date: string; start_time: string | null; end_time: string | null };

/** "2027-06-12" + 1 day, in plain date arithmetic (no time zone). */
function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Events that run past midnight into the next day (an end at or before the
 * start, as event_span reads it; ending exactly at 00:00 doesn't count),
 * keyed by that next day — the calendar draws them there as a
 * "продолжува" item. Pure.
 */
export function continuationsByDate<T extends DatedTimes>(events: T[]): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const ev of events) {
    if (!ev.start_time || !ev.end_time) continue;
    const start = ev.start_time.slice(0, 5);
    const end = ev.end_time.slice(0, 5);
    if (end > start || end === "00:00") continue;
    const day = nextDay(ev.event_date);
    result.set(day, [...(result.get(day) ?? []), ev]);
  }
  return result;
}
