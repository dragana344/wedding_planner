// The guests' answers as donut-chart segments with counts and whole-number
// percentages (pack D). Pure, so it is unit-tested without rendering.
import type { GuestStats } from "@/lib/couple/guests";
import { countOf } from "@/lib/plural";

export type DonutKey = "confirmed" | "waiting" | "declined";

export interface DonutSegment {
  key: DonutKey;
  label: string;
  color: string;
  count: number;
  /** Whole percent of the total; the three always add up to 100 when anyone is on the list. */
  percent: number;
}

const CATEGORIES: { key: DonutKey; label: string; color: string }[] = [
  { key: "confirmed", label: "Потврдено", color: "#5a8f5e" },
  { key: "waiting", label: "Ќе одговорам подоцна / Без одговор", color: "#d19a3a" },
  { key: "declined", label: "Нема да присуствуваат", color: "#a4442f" },
];

/**
 * Percentages by the largest-remainder method, so rounded values still add up
 * to exactly 100 (33 + 33 + 33 would not). All zeros for an empty total.
 */
export function wholePercents(counts: readonly number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((c) => (c / total) * 100);
  const floors = exact.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    floors[index] += 1;
    left -= 1;
  }
  return floors;
}

/** Answers for the donut: everyone who is neither confirmed nor declined counts as waiting. */
export function donutSegments(stats: Pick<GuestStats, "total" | "confirmed" | "declined">): DonutSegment[] {
  const counts: Record<DonutKey, number> = {
    confirmed: stats.confirmed,
    declined: stats.declined,
    waiting: Math.max(0, stats.total - stats.confirmed - stats.declined),
  };
  const percents = wholePercents(CATEGORIES.map((c) => counts[c.key]));
  return CATEGORIES.map((c, i) => ({ ...c, count: counts[c.key], percent: percents[i] }));
}

/** The chart's text alternative: "Потврдено 2 (50%), …". */
export function donutAltText(segments: readonly DonutSegment[], total: number, manual: number): string {
  const parts = segments.map((s) => `${s.label} ${s.count} (${s.percent}%)`);
  return `Одговори од ${countOf(total, "гостин", "гости")}: ${parts.join(", ")}. Рачно евидентирани гости: ${manual}.`;
}
