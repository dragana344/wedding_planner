import { describe, it, expect } from "vitest";
import { donutAltText, donutSegments, wholePercents } from "@/lib/couple/guest-donut";

describe("wholePercents", () => {
  it("always adds up to 100 (largest remainder)", () => {
    expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(wholePercents([2, 1, 0])).toEqual([67, 33, 0]);
    expect(wholePercents([1, 1])).toEqual([50, 50]);
    expect(wholePercents([7, 3, 9]).reduce((a, b) => a + b, 0)).toBe(100);
  });
  it("is all zeros for an empty list", () => {
    expect(wholePercents([0, 0, 0])).toEqual([0, 0, 0]);
  });
});

describe("donutSegments", () => {
  it("counts everyone who is neither confirmed nor declined as waiting, and computes percents from the total", () => {
    const segments = donutSegments({ total: 10, confirmed: 5, declined: 1 });
    expect(segments.map((s) => [s.key, s.count, s.percent])).toEqual([
      ["confirmed", 5, 50],
      ["waiting", 4, 40],
      ["declined", 1, 10],
    ]);
  });
  it("updates with the numbers", () => {
    expect(donutSegments({ total: 4, confirmed: 4, declined: 0 }).map((s) => s.percent)).toEqual([100, 0, 0]);
    expect(donutSegments({ total: 0, confirmed: 0, declined: 0 }).map((s) => s.percent)).toEqual([0, 0, 0]);
  });
  it("has a text alternative with counts, percents and the manual guests", () => {
    const text = donutAltText(donutSegments({ total: 2, confirmed: 1, declined: 0 }), 2, 1);
    expect(text).toBe(
      "Одговори од 2 гости: Потврдено 1 (50%), Ќе одговорам подоцна / Без одговор 1 (50%), Нема да присуствуваат 0 (0%). Рачно евидентирани гости: 1.",
    );
  });
});
