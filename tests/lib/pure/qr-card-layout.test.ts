import { describe, expect, it } from "vitest";
import { PRINT_DESIGNS, printDesign } from "@/lib/media/print-designs";
import { QR_BORDER, cardRows, type CardRow } from "@/lib/media/qr-card-layout";
import { CARD_BODY, CARD_FOOTER, CARD_HEADING, QR_TILE_PERCENT } from "@/lib/media/qr-export";

// The rows both the print page and the downloaded picture place their text by.

const lines = (rows: CardRow[], kind: CardRow["kind"]) => rows.flatMap((r) => (r.kind === kind && r.kind !== "qr" ? r.lines : []));

describe("the rows of a QR card", () => {
  it("cut the agreed text into lines without changing a word", () => {
    for (const design of PRINT_DESIGNS) {
      const rows = cardRows(design, "Маса 12");
      expect(lines(rows, "title").join(" "), design.id).toBe(CARD_HEADING);
      expect(lines(rows, "body").join(" "), design.id).toBe(CARD_BODY);
      expect(lines(rows, "footer").join(" "), design.id).toBe(CARD_FOOTER);
      expect(lines(rows, "table"), design.id).toEqual(["Маса 12"]);
      expect(lines(rows, "heading").join(" "), design.id).toBe(design.heading?.text ?? "");
    }
  });

  it("never leave one word of the text alone on a line", () => {
    const rows = cardRows(printDesign("wedding-elegant"));
    for (const line of [...lines(rows, "title"), ...lines(rows, "body"), ...lines(rows, "footer")]) expect(line.split(" ").length, line).toBeGreaterThan(1);
  });

  it("stand one under another, with the middle of the block on zero", () => {
    for (const design of PRINT_DESIGNS) {
      for (const table of [undefined, "Маса 12"]) {
        const rows = cardRows(design, table);
        rows.slice(1).forEach((row, i) => expect(row.top, `${design.id}, ${row.kind}`).toBeGreaterThan(rows[i].top + rows[i].height));
        const last = rows[rows.length - 1];
        expect(rows[0].top, design.id).toBeCloseTo(-(last.top + last.height), 6);
      }
    }
  });

  it("keep the code's white tile at its share of the card, with the border outside it", () => {
    const tile = cardRows(printDesign("classic")).find((r) => r.kind === "qr")!;
    expect(tile.height).toBeCloseTo(QR_TILE_PERCENT + 2 * QR_BORDER, 6);
  });

  it("take the room for a table number from the heading", () => {
    const heading = (table?: string) => cardRows(printDesign("wedding-forever"), table).find((r) => r.kind === "heading")!.height;
    expect(heading("Маса 12")).toBeLessThan(heading());
  });
});
