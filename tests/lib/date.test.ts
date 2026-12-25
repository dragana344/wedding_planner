// @vitest-environment node
import { describe, it, expect, afterEach, vi } from "vitest";
import { localIsoDate, todayIn, formatMkDate, formatMkDateWithWeekday, skopjeWallClockToUtcIso } from "@/lib/date";

afterEach(() => {
  vi.useRealTimers();
});

describe("venue-local dates (REL-006)", () => {
  it("gives Skopje's date at 00:30 local time, when UTC is still on the previous day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-14T22:30:00Z")); // 00:30 CEST on the 15th
    expect(todayIn()).toBe("2026-06-15");
  });

  it("handles winter time (CET, UTC+1)", () => {
    expect(todayIn("Europe/Skopje", new Date("2026-01-09T23:30:00Z"))).toBe("2026-01-10");
    expect(todayIn("Europe/Skopje", new Date("2026-01-09T22:30:00Z"))).toBe("2026-01-09");
  });

  it("formats a Date's own calendar fields without shifting to UTC", () => {
    expect(localIsoDate(new Date(2026, 5, 15))).toBe("2026-06-15");
  });

  it("prefixes the weekday in Macedonian", () => {
    expect(formatMkDateWithWeekday("2026-10-18")).toBe("недела, 18 октомври 2026");
  });

  it("leaves the year out where the screen already says it", () => {
    expect(formatMkDate("2026-12-05", { year: false })).toBe("5 декември");
    expect(formatMkDate("2026-12-05")).toBe("5 декември 2026");
  });
});

describe("msUntilNextMidnightIn / addDaysToIso", () => {
  it("counts to Skopje's midnight, not the machine's", async () => {
    const { msUntilNextMidnightIn } = await import("@/lib/date");
    // 22:30 UTC in November = 23:30 in Skopje: half an hour left.
    expect(msUntilNextMidnightIn("Europe/Skopje", new Date("2026-11-19T22:30:00Z"))).toBe(30 * 60 * 1000);
    // Summer (UTC+2): 21:59:59 UTC = 23:59:59 → at least a second.
    expect(msUntilNextMidnightIn("Europe/Skopje", new Date("2026-07-01T21:59:59.500Z"))).toBe(1000);
  });

  it("adds calendar days across month and year ends", async () => {
    const { addDaysToIso } = await import("@/lib/date");
    expect(addDaysToIso("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDaysToIso("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDaysToIso("2028-02-28", 1)).toBe("2028-02-29");
  });
});

describe("skopjeWallClockToUtcIso", () => {
  it("reads the clock in Skopje, summer and winter", () => {
    expect(skopjeWallClockToUtcIso("2027-06-12", "18:00:00")).toBe("2027-06-12T16:00:00.000Z");
    expect(skopjeWallClockToUtcIso("2027-12-12", "18:00")).toBe("2027-12-12T17:00:00.000Z");
  });
});
