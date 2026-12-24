// Where every line of the album QR card stands. The print page and the canvas
// behind the PNG and the PDF both place the text from here, so what is clear of
// the artwork on one is clear of it on the other. Sizes and positions are in
// percent of the card's width; the block is centred on the design's `middle`.
//
// The line breaks are fixed: free wrapping gave another height for every font
// and left one word alone on a line.
import type { PrintDesign } from "@/lib/media/print-designs";
import { CARD_BODY, CARD_FOOTER, CARD_HEADING, QR_TILE_PERCENT } from "@/lib/media/qr-export";

/** Border of the white tile, outside its QR_TILE_PERCENT. */
export const QR_BORDER = 0.4;

type TextKind = "heading" | "table" | "title" | "body" | "footer";
export type CardRow =
  | { kind: TextKind; lines: string[]; size: number; lineHeight: number; top: number; height: number }
  | { kind: "qr"; top: number; height: number };

/** The text of each block, and after which words a new line starts. */
const LINES = {
  title: breakAfter(CARD_HEADING, "ВАШИТЕ"),
  body: breakAfter(CARD_BODY, "споделете ги", "ден.", "создаваме"),
  footer: breakAfter(CARD_FOOTER, "спомени"),
};

function breakAfter(text: string, ...ends: string[]): string[] {
  const lines: string[] = [];
  let rest = text;
  for (const end of ends) {
    const at = rest.indexOf(end) + end.length;
    lines.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  return [...lines, rest];
}

/** The rows from top to bottom. `top` is the distance from the block's middle (negative above it). */
export function cardRows(design: Pick<PrintDesign, "heading" | "theme">, table?: string): CardRow[] {
  const rows: CardRow[] = [];
  let y = 0;
  const text = (kind: TextKind, lines: string[], size: number, lineHeight: number, gap: number) => {
    const height = lines.length * size * lineHeight;
    rows.push({ kind, lines, size, lineHeight, top: y, height });
    y += height + gap;
  };
  if (design.heading) {
    // The table number takes its room from the heading above it.
    const size = design.theme.headingSize * (table ? 0.75 : 1);
    // The tails of the "playful" letters (ј, р) hang below their own line.
    const tails = design.heading.font === "playful" ? 0.3 * size : 0;
    text("heading", design.heading.lines ?? [design.heading.text], size, 1.15, 1.2 + tails);
  }
  if (table) text("table", [table], 4.2, 1.15, 1);
  text("title", LINES.title, 3.2, 1.25, 1.4);
  const tile = QR_TILE_PERCENT + 2 * QR_BORDER;
  rows.push({ kind: "qr", top: y, height: tile });
  y += tile + 2;
  text("body", LINES.body, 2.8, 1.35, 1.4);
  text("footer", LINES.footer, 2.5, 1.3, 0);
  return rows.map((row) => ({ ...row, top: row.top - y / 2 }));
}
