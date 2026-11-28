import { describe, it, expect } from "vitest";
import { endsNextDay, eventEndLocal, hasEventEnded } from "@/lib/venue/event-end";
import { nowLocalIn } from "@/lib/date";

// Skopje is UTC+1 in winter: 00:00 UTC on 11 Jan is 01:00 in Skopje.
const at = (iso: string) => new Date(iso);

describe("eventEndLocal (decision 4, 0186's event_span)", () => {
  it("ends on its own day when the end is after the start", () => {
    expect(eventEndLocal({ event_date: "2031-01-10", start_time: "12:00:00", end_time: "16:00:00" })).toBe("2031-01-10T16:00");
  });
  it("runs into the next day when the end is at or before the start", () => {
    expect(eventEndLocal({ event_date: "2031-01-10", start_time: "20:00", end_time: "03:00" })).toBe("2031-01-11T03:00");
    expect(eventEndLocal({ event_date: "2031-01-10", start_time: "20:00", end_time: "20:00" })).toBe("2031-01-11T20:00");
  });
  it("no end time: the end of that day; no times at all: the whole day", () => {
    expect(eventEndLocal({ event_date: "2031-01-10", start_time: "20:00", end_time: null })).toBe("2031-01-11T00:00");
    expect(eventEndLocal({ event_date: "2031-01-10", start_time: null, end_time: null })).toBe("2031-01-11T00:00");
    expect(eventEndLocal({ event_date: "2031-01-31", start_time: null, end_time: "00:00" })).toBe("2031-02-01T00:00");
  });
});

describe("hasEventEnded", () => {
  const party = { event_date: "2031-01-10", start_time: "20:00", end_time: "03:00" };
  it("a party ending 03:00 the next day is still on at 01:00 Skopje", () => {
    expect(nowLocalIn("Europe/Skopje", at("2031-01-11T00:00:00Z"))).toBe("2031-01-11T01:00");
    expect(hasEventEnded(party, at("2031-01-11T00:00:00Z"))).toBe(false);
  });
  it("and has ended at 03:00", () => {
    expect(hasEventEnded(party, at("2031-01-11T02:00:00Z"))).toBe(true);
  });
  it("an event without an end time ends at midnight Skopje, not UTC", () => {
    const day = { event_date: "2031-01-10", start_time: "12:00", end_time: null };
    expect(hasEventEnded(day, at("2031-01-10T22:59:00Z"))).toBe(false);
    expect(hasEventEnded(day, at("2031-01-10T23:00:00Z"))).toBe(true);
  });
});

describe("endsNextDay (0191: the hint under the end time)", () => {
  it("an end at or before the start is the next day's", () => {
    expect(endsNextDay("19:00", "02:00")).toBe(true);
    expect(endsNextDay("19:00", "19:00")).toBe(true);
    expect(endsNextDay("19:00:00", "02:00")).toBe(true);
  });
  it("an end after the start is the same day; a missing time says nothing", () => {
    expect(endsNextDay("19:00", "23:00")).toBe(false);
    expect(endsNextDay("19:00", "")).toBe(false);
    expect(endsNextDay(null, "02:00")).toBe(false);
  });
});
