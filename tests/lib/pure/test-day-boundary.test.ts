import { describe, it, expect } from "vitest";
import { addDaysToIso, todayIn } from "@/lib/date";

// The DB tests build "N days from now" as the venue sees it. The old helper
// used the UTC date, which is one day behind between 00:00 and 01:00 (02:00 in
// summer) in Skopje. Pinned at fixed instants around local midnight.
const oldHelper = (now: Date, days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
const newHelper = (now: Date, days: number) => addDaysToIso(todayIn(undefined, now), days);

const CASES: [string, string, string][] = [
  // winter (CET, UTC+1): Skopje midnight = 23:00Z
  ["winter 23:30 local", "2026-01-14T22:30:00Z", "2026-01-14"],
  ["winter 00:07 local", "2026-01-14T23:07:00Z", "2026-01-15"],
  ["winter 00:59 local", "2026-01-14T23:59:00Z", "2026-01-15"],
  ["winter 01:00 local", "2026-01-15T00:00:00Z", "2026-01-15"],
  // summer (CEST, UTC+2): Skopje midnight = 22:00Z
  ["summer 23:30 local", "2026-07-14T21:30:00Z", "2026-07-14"],
  ["summer 00:07 local", "2026-07-14T22:07:00Z", "2026-07-15"],
  ["summer 01:59 local", "2026-07-14T23:59:00Z", "2026-07-15"],
  ["summer 02:00 local", "2026-07-15T00:00:00Z", "2026-07-15"],
];

describe("test date helper around Skopje midnight", () => {
  it.each(CASES)("%s: today and tomorrow are the venue's dates", (_name, instant, localToday) => {
    const now = new Date(instant);
    expect(newHelper(now, 0)).toBe(localToday);
    expect(newHelper(now, 1)).toBe(addDaysToIso(localToday, 1));
  });

  it("the old UTC helper was a day behind inside the local-midnight window (why 'the day before' failed)", () => {
    for (const instant of ["2026-01-14T23:07:00Z", "2026-07-14T22:07:00Z"]) {
      const now = new Date(instant);
      expect(oldHelper(now, 1)).toBe(addDaysToIso(todayIn(undefined, now), 0));
    }
  });

  it("crosses a month and a DST change without drifting", () => {
    expect(newHelper(new Date("2026-03-28T23:30:00Z"), 1)).toBe("2026-03-30"); // 00:30 local on 29 Mar, the day clocks go forward
    expect(newHelper(new Date("2026-10-31T22:30:00Z"), 1)).toBe("2026-11-01"); // 23:30 local on 31 Oct, after clocks went back
    expect(newHelper(new Date("2026-10-31T23:30:00Z"), 1)).toBe("2026-11-02"); // 00:30 local on 1 Nov
  });
});
