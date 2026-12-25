import { describe, it, expect } from "vitest";
import { dateParam, firstParam, parseEventFilters, parseVenueFilters } from "@/lib/admin/list-filters";
import { attachmentsError, ATTACHMENTS_TOO_LARGE_ERROR, TOO_MANY_ATTACHMENTS_ERROR } from "@/lib/admin/attachment-limits";
import { formatDenExact } from "@/lib/money";

const ID = "11111111-1111-4111-8111-111111111111";

describe("admin list filters: a value Postgres would refuse is dropped (T1.5)", () => {
  it("venues", () => {
    expect(parseVenueFilters({ q: " Езеро ", plan: ID })).toEqual({ q: "Езеро", planId: ID });
    expect(parseVenueFilters({ plan: "invalid" })).toEqual({ q: undefined, planId: undefined });
    expect(parseVenueFilters({ q: ["а", "б"], plan: [ID, "x"] })).toEqual({ q: "а", planId: ID });
    expect(firstParam("а\u0000б")).toBe("аб");
  });
  it("events", () => {
    expect(parseEventFilters({ venue: ID, from: "2026-02-28", to: "2028-02-29", status: "confirmed" })).toEqual({ venueId: ID, from: "2026-02-28", to: "2028-02-29", status: "confirmed" });
    expect(parseEventFilters({ venue: "bad", from: "2026-02-30", to: "28.02.2026", status: "x" })).toEqual({ venueId: undefined, from: undefined, to: undefined, status: undefined });
    expect(dateParam("0000-01-01")).toBeUndefined();
  });
});

describe("task attachments: 4 MB together, the most one request may carry", () => {
  it("counts all the files", () => {
    const mb = 1024 * 1024;
    expect(attachmentsError([{ size: 2 * mb }, { size: 2 * mb }])).toBeNull();
    expect(attachmentsError([{ size: 2 * mb }, { size: 2 * mb + 1 }])).toBe(ATTACHMENTS_TOO_LARGE_ERROR);
    expect(attachmentsError(Array.from({ length: 6 }, () => ({ size: 1 })))).toBe(TOO_MANY_ATTACHMENTS_ERROR);
  });
});

describe("formatDenExact", () => {
  it.each([[4500, "4.500\u00a0ден"], [4500.5, "4.500,50\u00a0ден"], [1234567.05, "1.234.567,05\u00a0ден"], [0.01, "0,01\u00a0ден"], [-12.3, "-12,30\u00a0ден"]])("%s → %s", (n, text) => {
    expect(formatDenExact(n)).toBe(text);
  });
});
