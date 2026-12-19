import { describe, it, expect } from "vitest";
import { firstReservationSlot, isPastSlot, nextFreeHour } from "@/lib/venue/reservation-slot";

const hourly = (reserved: Record<number, number>) =>
  Array.from({ length: 24 }, (_, hour) => ({ hour, reservedTables: reserved[hour] ?? 0, totalTables: 2, pct: 0 }));

describe("first time offered for a new reservation (T1.3)", () => {
  it("is the next full hour, never a past one", () => {
    expect(firstReservationSlot("2026-12-19T17:20")).toEqual({ date: "2026-12-19", time: "18:00" });
    expect(firstReservationSlot("2026-12-19T17:00")).toEqual({ date: "2026-12-19", time: "17:00" });
  });

  it("starts at 11:00 in the morning and moves to tomorrow after 23:00", () => {
    expect(firstReservationSlot("2026-12-19T07:40")).toEqual({ date: "2026-12-19", time: "11:00" });
    expect(firstReservationSlot("2026-12-31T23:05")).toEqual({ date: "2027-01-01", time: "11:00" });
  });

  it("skips hours with no free table", () => {
    expect(nextFreeHour("18:00", hourly({ 18: 2, 19: 2, 20: 1 }))).toBe("20:00");
    expect(nextFreeHour("18:30", hourly({ 18: 1 }))).toBe("18:30");
    expect(nextFreeHour("22:00", hourly({ 22: 2, 23: 2 }))).toBeNull();
  });

  it("calls a slot past only after half an hour", () => {
    expect(isPastSlot("2026-12-19", "17:00", "2026-12-19T17:30")).toBe(false);
    expect(isPastSlot("2026-12-19", "17:00", "2026-12-19T17:31")).toBe(true);
    expect(isPastSlot("2026-12-18", "23:00", "2026-12-19T00:10")).toBe(true);
    expect(isPastSlot("2026-12-20", "01:00", "2026-12-19T17:31")).toBe(false);
  });
});
