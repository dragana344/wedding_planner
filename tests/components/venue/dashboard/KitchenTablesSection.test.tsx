import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import { KitchenTablesSection } from "@/components/venue/dashboard/KitchenTablesSection";
import * as client from "@/lib/venue/kitchen-tables-client";
import type { KitchenTablesView } from "@/lib/kitchen-tables";

afterEach(() => vi.restoreAllMocks());

const SENTINEL = "SENTINEL_GUEST_NAME_Ана_Петрова";

/** True when the sentinel (or anything name-like) ended up in the rendered page. */
const leaks = (el: HTMLElement) => (el.textContent ?? "").includes(SENTINEL);

const totals = { seats: 0, menus: [], noMeal: 0, noChoice: 0, mixedGroups: [], allergies: [], unseatedAllergies: [] };
const empty: KitchenTablesView = { tables: [], emptyTables: 0, isEmpty: true, sentEstimated: 0, hasSent: false, sentHeadcount: null, seatingNotice: null, mismatch: [], totals };
// The upstream data carries the sentinel in places a careless component could print:
// extra properties on the table, the seat line and the totals (the type forbids them; a leaky API would not).
const filled = {
  tables: [
    {
      elementId: "t1", roomId: "r1", roomName: "Сала", title: "Маса 1", seatCount: 2,
      seats: [
        { seatNumber: 1, label: "Месо", status: "menu", guestName: SENTINEL },
        { seatNumber: 2, label: "Мешано (група 1)", status: "mixed", guestName: SENTINEL },
      ],
      menus: [{ name: "Месо", count: 1 }], noMeal: 0, noChoice: 0,
      mixedGroups: [{ group: 1, size: 3, text: "2× Месо + 1× Посно", seatsHere: 1 }],
      allergies: [{ text: "без глутен", count: 1 }],
      guestName: SENTINEL,
    },
  ],
  emptyTables: 0, isEmpty: false, hasSent: true, sentHeadcount: 2, seatingNotice: null, sentEstimated: 0, mismatch: [{ menuId: "m1", name: "Месо", seats: 1, sent: 4 }],
  totals: {
    ...totals, seats: 2, menus: [{ name: "Месо", count: 1 }], mixedGroups: [{ group: 1, size: 3, text: "2× Месо + 1× Посно" }],
    allergies: [{ text: "без глутен", count: 1 }], guestName: SENTINEL,
  },
} as unknown as KitchenTablesView;

describe("KitchenTablesSection", () => {
  it("shows the clear empty state when no seating exists, with the print link and the PDF button", async () => {
    vi.spyOn(client, "fetchKitchenTables").mockResolvedValue(empty);
    render(<KitchenTablesSection eventId="e1" />);
    expect(await screen.findByText("Распоредот на маси сè уште не е направен - нема што да се прикаже.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Печати лист за кујна" })).toHaveAttribute("href", "/venue/events/e1/print/kitchen");
    expect(screen.getByRole("button", { name: "Преземи PDF по маса" })).toBeInTheDocument();
  });

  it("links to the printable hall sketch with the table numbers", async () => {
    vi.spyOn(client, "fetchKitchenTables").mockResolvedValue(empty);
    render(<KitchenTablesSection eventId="e1" />);
    const link = await screen.findByRole("link", { name: "Скица на масите" });
    expect(link).toHaveAttribute("href", "/venue/events/e1/print/plan");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("lists tables with seats and menus and the mismatch notice, but no notice about unconfirmed seating", async () => {
    vi.spyOn(client, "fetchKitchenTables").mockResolvedValue(filled);
    render(<KitchenTablesSection eventId="e1" />);
    const table = await screen.findByRole("region", { name: "Маса 1" });
    expect(within(table).getByText("Мешано (група 1)")).toBeInTheDocument();
    expect(within(table).getByText(/група од 3: 2× Месо \+ 1× Посно/)).toBeInTheDocument();
    expect(within(table).getByText(/без глутен ×1/)).toBeInTheDocument();
    expect(screen.getByText(/Зафатени места:/)).toBeInTheDocument();
    const notes = screen.getAllByRole("status").map((n) => n.textContent ?? "");
    expect(notes.some((t) => t.includes("Распоредот не е потврден"))).toBe(false);
    expect(notes.some((t) => t.includes("Месо - столчиња 1, испратено 4"))).toBe(true);
  });

  it("shows the seating-not-finished notice in the event window when the view carries it", async () => {
    vi.spyOn(client, "fetchKitchenTables").mockResolvedValue({ ...filled, sentHeadcount: 5, seatingNotice: "Распоредот не е завршен: седнати се 2 од 5 лица." } as KitchenTablesView);
    render(<KitchenTablesSection eventId="e1" />);
    expect(await screen.findByText("Распоредот не е завршен: седнати се 2 од 5 лица.")).toBeInTheDocument();
  });

  it("never prints a name from the upstream data (and the check can fail: positive control)", async () => {
    vi.spyOn(client, "fetchKitchenTables").mockResolvedValue(filled);
    const { container } = render(<KitchenTablesSection eventId="e1" />);
    await screen.findByRole("region", { name: "Маса 1" });
    expect(leaks(container)).toBe(false);
    // Control: a component that does print it is caught by the same check.
    const control = render(<p>{`Гостин: ${SENTINEL}`}</p>);
    expect(leaks(control.container)).toBe(true);
  });

  it("shows an error with a retry when the read fails", async () => {
    const spy = vi.spyOn(client, "fetchKitchenTables").mockRejectedValueOnce(new Error("x")).mockResolvedValue(empty);
    render(<KitchenTablesSection eventId="e1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Распоредот по маса не можеше да се вчита.");
    fireEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));
    expect(await screen.findByText(/нема што да се прикаже/)).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("a failed PDF download shows a Macedonian error instead of saving the response", async () => {
    vi.spyOn(client, "fetchKitchenTables").mockResolvedValue(empty);
    const download = vi.spyOn(client, "downloadKitchenTablesPdf").mockRejectedValue(new Error(client.KITCHEN_PDF_ERROR));
    render(<KitchenTablesSection eventId="e1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Преземи PDF по маса" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(client.KITCHEN_PDF_ERROR));
    expect(download).toHaveBeenCalledWith("e1");
  });
});

describe("downloadKitchenTablesPdf", () => {
  it("refuses a JSON error response and a non-ok response, saving nothing", async () => {
    const create = vi.fn();
    const original = URL.createObjectURL;
    URL.createObjectURL = create;
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ error: "x" }), { status: 200, headers: { "content-type": "application/json" } }));
    await expect(client.downloadKitchenTablesPdf("e1")).rejects.toThrow(client.KITCHEN_PDF_ERROR);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("nope", { status: 500, headers: { "content-type": "application/pdf" } }));
    await expect(client.downloadKitchenTablesPdf("e1")).rejects.toThrow(client.KITCHEN_PDF_ERROR);
    expect(create).not.toHaveBeenCalled();
    URL.createObjectURL = original;
  });
});
