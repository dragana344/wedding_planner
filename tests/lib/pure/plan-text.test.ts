import { describe, it, expect } from "vitest";
import { fitPlanText, type PlanText } from "@/lib/seating/plan-text";

/** A round table as the plan draws it: 180 cm at 0.4 px per cm, white outline of 3 px. */
const table = (zoom: number, over: Partial<Parameters<typeof fitPlanText>[0]> = {}) =>
  fitPlanText({ label: "Маса 1", badge: "8/10", shape: "circle", width: 72 * zoom, height: 72 * zoom, inset: 1.5, ...over });
const words = (t: PlanText) => [...t.label.map((l) => l.text), ...(t.badge ? [t.badge.text] : [])];

/** Every corner of every line lies inside the shape. Letters of Manrope: at least 0.52 em wide on average, 0.72 em high. */
function inside(t: PlanText, shape: "circle" | "rect", w: number, h: number) {
  const [boxW, boxH] = t.vertical ? [h, w] : [w, h];
  return [...t.label, ...(t.badge ? [t.badge] : [])].every((l) => {
    const x = (l.text.length * l.size * 0.52) / 2;
    const y = Math.abs(l.dy) + l.size * 0.36;
    return shape === "circle" ? Math.hypot(x, y) <= w / 2 : x <= boxW / 2 && y <= boxH / 2;
  });
}

describe("fitPlanText", () => {
  it("a table with room keeps its whole name and the seats under it", () => {
    expect(words(table(1))).toEqual(["Маса 1", "8/10"]);
    expect(words(table(0.74))).toEqual(["Маса 1", "8/10"]);
    expect(table(1).short).toBe(false);
  });

  it("the name of a numbered table stays on one line, a little smaller before it gives way to the number", () => {
    for (const zoom of [0.73, 0.69]) {
      const t = table(zoom, { label: "Маса 12" });
      expect(words(t), `at ${zoom}`).toEqual(["Маса 12", "8/10"]);
      expect(t.label[0].size).toBe(10);
    }
  });

  it("a small one keeps its number, and the seats while they fit", () => {
    expect(words(table(0.62))).toEqual(["1", "8/10"]);
    expect(words(table(0.46))).toEqual(["1"]);
    expect(words(table(0.32))).toEqual(["1"]);
    expect(table(0.32).short).toBe(true);
  });

  it("tables of one size look the same, whatever their number and however full", () => {
    for (const zoom of [1, 0.8, 0.74, 0.7, 0.66, 0.62, 0.58, 0.54, 0.5, 0.46, 0.4, 0.36, 0.32, 0.25]) {
      const looks = [["Маса 1", "0/10"], ["Маса 9", "10/10"], ["Маса 12", "8/10"]].map(([label, badge]) => {
        const t = table(zoom, { label, badge });
        return JSON.stringify([t.label.map((l) => [l.size, l.dy, l.text.startsWith("Маса")]), t.badge?.dy ?? null]);
      });
      expect(new Set(looks).size, `at ${zoom}`).toBe(1);
    }
  });

  it("reads the number out of every name the panel gives a table", () => {
    for (const label of ["7", "7 (10)", "Маса 7", "Маса 7 (10)"]) expect(words(table(0.36, { label, badge: undefined }))).toEqual(["7"]);
    expect(words(table(1, { label: "Маса 7 (10)", badge: undefined }))).toEqual(["Маса 7", "(10)"]);
  });

  it("a name goes on two lines between words, gets smaller, and only then is shortened", () => {
    expect(words(table(1, { label: "Кумови на невестата", badge: undefined }))).toEqual(["Кумови на", "невестата"]);
    const smaller = table(0.86, { label: "Кумови на невестата", badge: undefined });
    expect(words(smaller)).toEqual(["Кумови на", "невестата"]);
    expect(smaller.label[0].size).toBeLessThan(11);
    const [shortened, ...rest] = words(table(0.5, { label: "Кумови на невестата", badge: undefined }));
    expect(shortened).toMatch(/^Кум.*…$/);
    expect(rest).toEqual([]);
  });

  it("nothing ever sticks out, at any size", () => {
    const labels = ["1", "12", "112", "Маса 5", "Маса 12", "Маса 12 (10)", "Маса на младенците", "Главна маса", "Маса за музика и фотографи", "Роднини", "Подиум", "Ѕид", "Бина за сликање", "Фиксен шанк"];
    for (const label of labels) for (const badge of [undefined, "0/10", "12/12"]) for (const d of [6, 10, 16, 20, 24, 28, 33, 40, 53, 60, 72, 110]) {
      expect(inside(fitPlanText({ label, badge, shape: "circle", width: d, height: d, inset: 1.5 }), "circle", d, d), `${label} ${badge} in a circle of ${d}`).toBe(true);
      for (const [w, h] of [[d, d], [d * 3, d], [d, d * 3]]) {
        expect(inside(fitPlanText({ label, badge, shape: "rect", width: w, height: h, inset: 1 }), "rect", w, h), `${label} ${badge} in ${w}x${h}`).toBe(true);
      }
    }
  });

  it("the name of a narrow upright element is written along it", () => {
    const bar = fitPlanText({ label: "Фиксен шанк", shape: "rect", width: 24, height: 120, inset: 1 });
    expect(bar.vertical).toBe(true);
    expect(words(bar)).toEqual(["Фиксен шанк"]);
    // With room across it stays level.
    expect(fitPlanText({ label: "Бина", shape: "rect", width: 60, height: 160, inset: 1 }).vertical).toBe(false);
  });

  it("inside a parent's CSS scale the text is as large on screen as without one", () => {
    const scaled = table(1, { scale: 0.36 });
    const drawn = table(0.36, { inset: 1.5 * 0.36 });
    expect(words(scaled)).toEqual(words(drawn));
    expect(scaled.label[0].size * 0.36).toBeCloseTo(drawn.label[0].size, 6);
    // Enlarged by the parent, it grows with the plan as before.
    expect(table(1, { scale: 1.4 })).toEqual(table(1));
  });

  it("without a name or seats there is nothing to write", () => {
    expect(table(1, { label: null, badge: undefined })).toEqual({ label: [], badge: null, vertical: false, short: false });
    expect(words(table(1, { label: null }))).toEqual(["8/10"]);
  });
});
