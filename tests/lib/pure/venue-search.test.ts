import { describe, it, expect } from "vitest";
import { otherScript, parseSearchQuery, phoneSearchDigits } from "@/lib/venue/search";
import { eventWindows, monthRange, monthsCovering, viewQuery } from "@/lib/venue/event-windows";

// Decision 7: one search box over name, phone, date and hall.

describe("parseSearchQuery", () => {
  it("nothing to search under two letters, unless it is a date or a phone", () => {
    expect(parseSearchQuery("")).toBeNull();
    expect(parseSearchQuery("   ")).toBeNull();
    expect(parseSearchQuery("а")).toBeNull();
    expect(parseSearchQuery("ан")).not.toBeNull();
  });

  it("Cyrillic words, lowercased, with their Latin spelling", () => {
    expect(parseSearchQuery("  Ана   МАРКО ")).toMatchObject({ words: ["ана", "марко"], alts: ["ana", "marko"], digits: null, date: null });
  });

  it("Latin words with their Cyrillic spelling, digraphs included", () => {
    expect(parseSearchQuery("Ljubica Đorđević")?.alts).toEqual(["љубица", "ѓорѓевиќ"]);
    expect(otherScript("dzhemal")).toBe("џемал");
    expect(otherScript("shkolka")).toBe("школка");
    expect(otherScript("Њуша")).toBe("njusha");
  });

  it("keeps % and _ as typed (the database matches them literally)", () => {
    expect(parseSearchQuery("100%")?.words).toEqual(["100%"]);
    expect(parseSearchQuery("a_b")?.words).toEqual(["a_b"]);
  });

  it("reads dates: dd.mm.yyyy, d.m, dd/mm/yy, ISO; refuses impossible ones", () => {
    expect(parseSearchQuery("12.06.2027")?.date).toEqual({ day: 12, month: 6, year: 2027 });
    expect(parseSearchQuery("1.6")?.date).toEqual({ day: 1, month: 6, year: null });
    expect(parseSearchQuery("12.06.")?.date).toEqual({ day: 12, month: 6, year: null });
    expect(parseSearchQuery("12/06/27")?.date).toEqual({ day: 12, month: 6, year: 2027 });
    expect(parseSearchQuery("2027-06-12")?.date).toEqual({ day: 12, month: 6, year: 2027 });
    expect(parseSearchQuery("32.01")?.date).toBeNull();
    expect(parseSearchQuery("12.13")?.date).toBeNull();
  });

  it("a date is not also a phone", () => {
    expect(parseSearchQuery("12.06.2027")?.digits).toBeNull();
  });

  it("reads phones in any common format, without 0 / +389", () => {
    for (const typed of ["070 123 456", "070/123-456", "+389 70 123 456", "0038970123456", "(070) 123456"]) {
      expect(parseSearchQuery(typed)?.digits).toBe("70123456");
    }
    expect(phoneSearchDigits("123 456")).toBe("123456");
    expect(phoneSearchDigits("07")).toBeNull();
    expect(phoneSearchDigits("Ана 070")).toBeNull();
  });

  it("cuts very long text", () => {
    expect(parseSearchQuery("а".repeat(500))?.words[0]).toHaveLength(60);
  });
});

describe("event list windows", () => {
  it("week ends on Sunday, month on its last day", () => {
    expect(eventWindows("2026-11-19")).toEqual({ weekEnd: "2026-11-22", monthEnd: "2026-11-30" });
    expect(eventWindows("2026-11-22")).toEqual({ weekEnd: "2026-11-22", monthEnd: "2026-11-30" });
    expect(eventWindows("2028-02-28").monthEnd).toBe("2028-02-29");
  });

  it("each view's days and order", () => {
    expect(viewQuery("upcoming", "2026-11-19")).toEqual({ from: "2026-11-19", order: "asc" });
    expect(viewQuery("today", "2026-11-19")).toEqual({ from: "2026-11-19", to: "2026-11-19", order: "asc" });
    expect(viewQuery("week", "2026-11-19")).toEqual({ from: "2026-11-19", to: "2026-11-22", order: "asc" });
    expect(viewQuery("past", "2026-11-19")).toEqual({ before: "2026-11-19", order: "desc" });
  });

  it("months covering a range, across a year end", () => {
    expect(monthsCovering("2026-11-24", "2027-01-05")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(monthsCovering("2026-11-01", "2026-11-30")).toEqual(["2026-11"]);
    expect(monthRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });
});
