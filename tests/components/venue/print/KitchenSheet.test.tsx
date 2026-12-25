import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { KitchenSheet } from "@/components/venue/print/KitchenSheet";
import type { PrintRoom } from "@/lib/seating/print";
import type { KitchenSheetData } from "@/lib/venue/kitchen-sheet";

const sketchRoom: PrintRoom = {
  id: "r1", name: "Голема сала", widthCm: 3000, heightCm: 2000,
  items: [
    { id: "a", kind: "table", shape: "circle", x: 100, y: 100, w: 180, h: 180, rotation: 0, text: "3", vertical: false },
    { id: "b", kind: "table", shape: "circle", x: 400, y: 100, w: 180, h: 180, rotation: 0, text: "4", vertical: false },
    { id: "h", kind: "named-table", shape: "rect", x: 1000, y: 50, w: 600, h: 90, rotation: 0, text: "1 · Младенци", vertical: false },
  ],
};

const base: KitchenSheetData = {
  title: "Ана и Марко",
  date: "01.06.2030",
  start: "19:00",
  halls: ["Голема сала"],
  generatedAt: "20.05.2030 12:00",
  latest: {
    id: "s1", sentAt: "2030-05-18T08:00:00Z", sentBy: "Младенците", seenAt: null, seenBy: null, source: "couple",
    unanswered: 5, allergySummary: null, allergyNotes: null,
    numbers: { menus: [{ id: "a", name: "Месо", count: 150 }], total: 150, noMeal: 6 },
    estimate: { menus: [{ id: "a", name: "Месо", count: 24 }], total: 24 },
  },
  menus: [{ id: "a", name: "Месо", count: 174, estimated: 24 }],
  meals: 174,
  estimated: 24,
  noMeal: 6,
  headcount: 180,
  allergySummary: null,
  tables: {
    isEmpty: false, emptyTables: 1, hasSent: true, sentHeadcount: 180, seatingNotice: null, sentEstimated: 0, mismatch: [],
    totals: {
      seats: 3, menus: [{ name: "Месо", count: 2 }], noMeal: 1, noChoice: 0, mixedGroups: [],
      allergies: [{ text: "ореви", count: 1 }], unseatedAllergies: [],
    },
    tables: [
      {
        elementId: "t3", roomId: "r1", roomName: "Голема сала", title: "Маса 3", seatCount: 3,
        seats: [
          { seatNumber: 1, label: "Месо", status: "menu" },
          { seatNumber: 2, label: "Месо", status: "menu" },
          { seatNumber: 3, label: "Деца без оброк", status: "no_meal" },
        ],
        menus: [{ name: "Месо", count: 2 }], noMeal: 1, noChoice: 0, mixedGroups: [],
        allergies: [{ text: "ореви", count: 1 }],
      },
    ],
  },
  sketch: [sketchRoom],
  changes: [{ id: "c1", text: "19.05.2030 10:00 · +2 Месо" }],
};

describe("KitchenSheet", () => {
  it("prints the headcount, menus with the estimate marked, no-meal, the tables with their seats and the changes", () => {
    render(<KitchenSheet data={base} />);
    expect(screen.getByRole("heading", { level: 1, name: "Ана и Марко" })).toBeInTheDocument();
    for (const fact of ["01.06.2030", "19:00", "Голема сала"]) expect(screen.getAllByText(fact).length).toBeGreaterThan(0);
    expect(screen.getByText(/Вкупно лица:/)).toHaveTextContent("Вкупно лица: 180 (од кои проценка: 24)");
    expect(screen.getByText("174 (од кои проценка: 24)")).toBeInTheDocument();
    const noMealRow = screen.getAllByText("Деца без оброк").map((n) => n.closest("tr")).find((r) => r && within(r).queryByText("6"))!;
    expect(within(noMealRow).getByText("6")).toBeInTheDocument();
    const table = screen.getByRole("region", { name: "Маса 3" });
    expect(within(table).getByText(/3 места/)).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText(/Алергии: ореви ×1/)).toBeInTheDocument();
    expect(screen.getByText("1 маса без заседнати гости не е прикажана.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("+2 Месо");
    expect(screen.getByText(/Генерирано на 20.05.2030 12:00/)).toBeInTheDocument();
    expect(screen.getByText(/5 гости немаа одговор/)).toBeInTheDocument();
  });

  it("prints no guest name, phone or status anywhere", () => {
    const { container } = render(<KitchenSheet data={base} />);
    expect(container.textContent).not.toMatch(/Ана Петрова|Телефон|\+389|070/);
  });

  it("shows the empty-seating message and the mismatch notice, never hiding the data", () => {
    const empty = { ...base.tables, isEmpty: true, tables: [] };
    const { unmount } = render(<KitchenSheet data={{ ...base, tables: empty }} />);
    expect(screen.getByText("Распоредот на маси сè уште не е направен - нема што да се прикаже.")).toBeInTheDocument();
    unmount();
    render(
      <KitchenSheet
        data={{ ...base, tables: { ...base.tables, mismatch: [{ menuId: "a", name: "Месо", seats: 2, sent: 5 }], sentEstimated: 24 } }}
      />,
    );
    const notes = screen.getAllByRole("status").map((n) => n.textContent);
    expect(notes.some((t) => t?.includes("Распоредот не е потврден"))).toBe(false);
    expect(notes.some((t) => t?.includes("Месо - столчиња 2, испратено 5") && t.includes("без проценката (24 лица)"))).toBe(true);
    expect(screen.getByRole("region", { name: "Маса 3" })).toBeInTheDocument();
  });

  it("shows the non-blocking seating-not-finished notice only when the view carries one, and keeps the empty state without it", () => {
    const { unmount } = render(<KitchenSheet data={base} />);
    expect(screen.queryByText(/Распоредот не е завршен/)).not.toBeInTheDocument();
    unmount();
    const notice = "Распоредот не е завршен: седнати се 3 од 180 лица.";
    const { unmount: u2 } = render(<KitchenSheet data={{ ...base, tables: { ...base.tables, seatingNotice: notice } }} />);
    expect(screen.getByText(notice)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Маса 3" })).toBeInTheDocument();
    u2();
    render(<KitchenSheet data={{ ...base, tables: { ...base.tables, isEmpty: true, tables: [], seatingNotice: null } }} />);
    expect(screen.queryByText(/Распоредот не е завршен/)).not.toBeInTheDocument();
    expect(screen.getByText("Распоредот на маси сè уште не е направен - нема што да се прикаже.")).toBeInTheDocument();
  });

  it("says there are no allergies only when nothing is reported; unseated guests' allergies stay visible", () => {
    const none = { ...base, tables: { ...base.tables, totals: { ...base.tables.totals, allergies: [], unseatedAllergies: [] } } };
    const { unmount } = render(<KitchenSheet data={none} />);
    expect(screen.getByText("Нема пријавени алергии.")).toBeInTheDocument();
    unmount();
    const unseated = { ...base, tables: { ...base.tables, totals: { ...base.tables.totals, allergies: [{ text: "млеко", count: 1 }], unseatedAllergies: [{ text: "млеко", count: 1 }] } } };
    render(<KitchenSheet data={unseated} />);
    expect(screen.queryByText("Нема пријавени алергии.")).toBeNull();
    // Once on the sheet, not again under the tables.
    expect(screen.getAllByText("млеко - 1 пријава")).toHaveLength(1);
    expect(screen.getAllByText("без распоредено место: 1")).toHaveLength(1);
  });

  it("the couple's allergy summary is shown with the list; nothing sent shows a plain note", () => {
    const { unmount } = render(<KitchenSheet data={{ ...base, allergySummary: "2 без ореви" }} />);
    expect(screen.getByText("Забелешка од парот (со испратените бројки): 2 без ореви")).toBeInTheDocument();
    unmount();
    render(<KitchenSheet data={{ ...base, latest: null, menus: [], changes: [] }} />);
    expect(screen.getByText("Парот сè уште не ги испратил бројките за мени.")).toBeInTheDocument();
    expect(screen.queryByText("Менија")).toBeNull();
  });

  it("draws the hall sketch at the top, before the headcount, with every table by its number and no names", () => {
    const { container } = render(<KitchenSheet data={base} />);
    const sketch = screen.getByRole("heading", { name: "Скица на салата" });
    expect(sketch.compareDocumentPosition(screen.getByText(/Вкупно лица:/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const svg = screen.getByTestId("kitchen-sketch-svg");
    expect(within(svg as unknown as HTMLElement).getByText("3")).toBeInTheDocument();
    expect(within(svg as unknown as HTMLElement).getByText("4")).toBeInTheDocument();
    expect(within(svg as unknown as HTMLElement).getByText("1 · Младенци")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Петровски/);
  });

  it("labels each hall only when the event has several, and shows no sketch when there is none", () => {
    const { unmount } = render(<KitchenSheet data={base} />);
    expect(screen.queryByText("Голема сала", { selector: "figcaption" })).toBeNull();
    unmount();
    const { unmount: u2 } = render(<KitchenSheet data={{ ...base, sketch: [sketchRoom, { ...sketchRoom, id: "r2", name: "Балкон" }] }} />);
    expect(screen.getAllByTestId("kitchen-sketch-svg")).toHaveLength(2);
    expect(screen.getByText("Балкон", { selector: "figcaption" })).toBeInTheDocument();
    u2();
    render(<KitchenSheet data={{ ...base, sketch: [] }} />);
    expect(screen.queryByRole("heading", { name: "Скица на салата" })).toBeNull();
  });

  it("identifies a table by its number: the couple's label never appears in the table list", () => {
    const named = { ...base, tables: { ...base.tables, tables: [{ ...base.tables.tables[0], title: "Маса 4" }] } };
    const { container } = render(<KitchenSheet data={named} />);
    expect(screen.getByRole("region", { name: "Маса 4" })).toBeInTheDocument();
    expect(container.textContent).not.toContain("Семејство Петровски");
  });
});
