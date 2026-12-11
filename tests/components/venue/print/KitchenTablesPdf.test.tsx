import { describe, it, expect } from "vitest";
import { isValidElement, type ReactNode } from "react";
import { buildKitchenTables, type KitchenSeatRow } from "@/lib/kitchen-tables";
import { KitchenSketchPdf, KitchenTablesPdf, PDF_WRAP_SEATS, SketchItem, renderKitchenTablesPdf } from "@/lib/venue/kitchen-tables-pdf";
import type { PrintRoom } from "@/lib/seating/print";
import type { KitchenSheetData } from "@/lib/venue/kitchen-sheet";

// The PDF's own text streams are compressed and font-encoded, so the text is
// read from the element tree the component produces: every string child, in
// order, plus the `wrap` flags of the table blocks.

const SENTINEL = "SENTINEL_NAME_Ана";

function texts(node: ReactNode, out: string[] = []): string[] {
  if (node == null || typeof node === "boolean") return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const n of node) texts(n, out);
    return out;
  }
  if (isValidElement<{ children?: ReactNode }>(node)) texts(node.props.children, out);
  return out;
}

function blocks(node: ReactNode, out: { wrap?: boolean; text: string }[] = []) {
  if (Array.isArray(node)) node.forEach((n) => blocks(n, out));
  else if (isValidElement<{ children?: ReactNode; wrap?: boolean }>(node)) {
    if (node.props.wrap !== undefined) out.push({ wrap: node.props.wrap, text: texts(node.props.children).join(" ") });
    blocks(node.props.children, out);
  }
  return out;
}

const seat = (n: number, over: Partial<KitchenSeatRow> = {}): KitchenSeatRow => ({
  roomId: "r1", elementId: "t1", seatNumber: n, status: "menu", menuTemplateId: "m1", menuName: "Месо", partyGroup: null, partyMenus: null, allergyNote: null, ...over,
});

function data(seats: KitchenSeatRow[], over: Partial<KitchenSheetData> = {}): KitchenSheetData {
  const tables = buildKitchenTables(
    [{ roomId: "r1", roomName: "Сала", tables: [{ elementId: "t1", number: 1 }] }],
    seats,
    { menus: [{ id: "m1", name: "Месо", count: 9 }], noMeal: 0, estimated: 3, headcount: 5 },
    [{ text: "ореви", total: 2, unseated: 1 }],
  );
  return {
    title: "Ана и Марко", date: "01.06.2030", start: "19:00", halls: ["Сала"], generatedAt: "20.05.2030 12:00", latest: null, menus: [], meals: 0,
    estimated: 0, noMeal: 0, headcount: 0, allergySummary: null, tables, sketch: [sketchRoom], changes: [], ...over,
  };
}

const sketchRoom: PrintRoom = {
  id: "r1", name: "Сала", widthCm: 3000, heightCm: 2000,
  items: [
    { id: "a", kind: "table", shape: "circle", x: 100, y: 100, w: 180, h: 180, rotation: 0, text: "4", vertical: false },
    { id: "h", kind: "named-table", shape: "rect", x: 1000, y: 50, w: 600, h: 90, rotation: 0, text: "1 · Младенци", vertical: false },
    { id: "z", kind: "zone", shape: "rect", x: 50, y: 1500, w: 150, h: 400, rotation: 0, text: "Музика", vertical: true },
  ],
};

/** Calls the sketch's own function components so their drawn text shows up in the tree. */
function expand(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  if (node.type === KitchenSketchPdf || node.type === SketchItem) {
    return expand((node.type as (p: unknown) => ReactNode)(node.props));
  }
  return { ...node, props: { ...node.props, children: expand(node.props.children) } } as ReactNode;
}

const render = (d: KitchenSheetData) => expand(KitchenTablesPdf({ data: d }) as ReactNode);

describe("KitchenTablesPdf text", () => {
  it("says Зафатени места, shows the totals, the unseated allergies and the mismatch with the estimate apart", () => {
    const t = texts(render(data([seat(1), seat(2)]))).join("\n");
    expect(t).toContain("Зафатени места: 2");
    expect(t).not.toContain("Заседнати");
    expect(t).toContain("2× Месо");
    expect(t).toContain("ореви — 2 пријави");
    expect(t).toContain("без распоредено место: 1");
    expect(t).toContain("колку покани ја пријавиле алергијата, не колку оброци");
    expect(t.split("ореви — 2 пријави")).toHaveLength(2);
    expect(t).toContain("без проценката (3 лица)");
    expect(t).not.toContain("не е потврден");
  });

  it("shows the seating-not-finished notice (fewer seats than sent), the more-seated notice, and none when equal", () => {
    expect(texts(render(data([seat(1), seat(2)]))).join("\n")).toContain("Распоредот не е завршен: седнати се 2 од 5 лица.");
    const more = Array.from({ length: 6 }, (_, i) => seat(i + 1));
    expect(texts(render(data(more))).join("\n")).toContain("Седнати се повеќе лица (6) отколку испратените (5).");
    const equal = Array.from({ length: 5 }, (_, i) => seat(i + 1));
    const t = texts(render(data(equal))).join("\n");
    expect(t).not.toContain("Распоредот не е завршен");
    expect(t).not.toContain("повеќе лица");
    expect(texts(render(data([]))).join("\n")).not.toContain("Распоредот не е завршен");
  });

  it("carries the changes since the sending (only when a sending exists)", () => {
    const changes = [{ id: "c1", text: "03.12.2026 14:05 · +2 Месо" }];
    expect(texts(render(data([seat(1)], { changes }))).join("\n")).not.toContain("Промени по испратените бројки");
    const latest = { sentAt: "2026-12-01T10:00:00Z", sentBy: "Невеста" } as unknown as KitchenSheetData["latest"];
    const t = texts(render(data([seat(1)], { latest, menus: [{ id: "m1", name: "Месо", count: 9, estimated: 0 }], changes }))).join("\n");
    expect(t).toContain("Промени по испратените бројки — проверете со парот");
    expect(t).toContain("• 03.12.2026 14:05 · +2 Месо");
  });

  it("keeps small tables in one piece and lets big ones wrap", () => {
    const small = blocks(render(data(Array.from({ length: 4 }, (_, i) => seat(i + 1))))).filter((b) => b.text.startsWith("Маса 1 ·"));
    expect(small.length).toBeGreaterThan(0);
    expect(small.every((b) => b.wrap === false)).toBe(true);
    const big = blocks(render(data(Array.from({ length: PDF_WRAP_SEATS + 1 }, (_, i) => seat(i + 1))))).filter((b) => b.text.startsWith("Маса 1 ·"));
    expect(big.some((b) => b.wrap === true)).toBe(true);
  });

  it("shows the allergies even when nobody is seated, and no name from a leaky row (with a positive control)", () => {
    const leaky = { ...seat(1), guestName: SENTINEL } as unknown as KitchenSeatRow;
    expect(texts(render(data([leaky]))).join("\n").includes(SENTINEL)).toBe(false);
    const empty = texts(render(data([]))).join("\n");
    expect(empty).toContain("Распоредот на маси сè уште не е направен");
    expect(empty).toContain("без распоредено место: 1");
    // Control: the extractor does see a name when one is rendered.
    expect(texts(render(data([seat(1)], { title: SENTINEL }))).join("\n").includes(SENTINEL)).toBe(true);
  });

  it("draws the hall sketch with the table numbers, before the headcount and the tables, with no names", () => {
    const t = texts(render(data([seat(1)]))).join("\n");
    expect(t).toContain("Скица на салата");
    expect(t).toContain("4");
    expect(t).toContain("1 · Младенци");
    expect(t.indexOf("Скица на салата")).toBeLessThan(t.indexOf("Распоред по маса"));
    expect(texts(render(data([seat(1)], { sketch: [] }))).join("\n")).not.toContain("Скица на салата");
  });

  it("names tables by number only: the couple's label never reaches the PDF", () => {
    const tables = buildKitchenTables(
      [{ roomId: "r1", roomName: "Сала", tables: [{ elementId: "t1", number: 4, label: "Семејство Петровски" } as { elementId: string; number: number }] }],
      [seat(1)],
      null,
    );
    const t = texts(render(data([seat(1)], { tables }))).join("\n");
    expect(t).toContain("Маса 4 · 1 место");
    expect(t).not.toContain("Петровски");
  });

  it("renders to a real PDF with the sketch (rotation, vertical text and all)", async () => {
    const buffer = await renderKitchenTablesPdf(data([seat(1)]));
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
