// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { AlbumQrPrint } from "@/components/couple/AlbumQrPrint";
import { PrintDesignArt } from "@/components/couple/PrintDesignArt";
import { PRINT_DESIGNS, printDesign } from "@/lib/media/print-designs";
import type { PrintFormat } from "@/lib/media/print-options";
import { drawQrCard } from "@/lib/media/qr-card-canvas";
import { cardRows } from "@/lib/media/qr-card-layout";
import { FORMAT_MM, pngSize } from "@/lib/media/qr-export";

// next/font is compiled by Next, not available here.
vi.mock("next/font/google", () => {
  const font = () => ({ className: "font" });
  return { Comfortaa: font, Cormorant_Garamond: font, Great_Vibes: font, Marck_Script: font, Montserrat: font, Pacifico: font };
});

// The text of the QR cards once got longer and ran over the leaves and the
// balloons, and nothing noticed. Here the artwork of every design is drawn and
// searched for under each line of text.

/**
 * The width of every line, in em, measured in Chrome: a heading in its own font,
 * the text in the wider of Georgia and Noto Serif (Android has no Georgia).
 * A new or longer line has to be measured before it can be checked.
 */
const EM: Record<string, number> = {
  "serif: Forever": 2.65,
  "serif: Среќен роденден": 6.12,
  "serif: Крштевање": 4.5,
  "serif: Честитки": 4.02,
  "serif: Среќна годишнина": 7.08,
  "serif: Среќна Нова Година": 7.67,
  "serif: Споделете ги моментите": 9.85,
  "script: Forever": 2.66,
  "script: Love": 1.61,
  "cursive: Среќна годишнина": 7.59,
  "playful: Среќен роденден": 6.78,
  "playful: Добредојде, бебе": 7.05,
  "playful: Среќна Нова Година": 8.86,
  "hand: Семејни моменти": 9.94,
  "hand: Училишна забава": 9.68,
  "sans: Споделете ги": 7.23,
  "sans: моментите": 5.93,
  "Маса 60": 3.95,
  "СПОДЕЛЕТЕ ГИ ВАШИТЕ": 15.28,
  "СПОМЕНИ СО НАС!": 11.72,
  "Скенирајте го QR-кодот и споделете ги": 19.72,
  "вашите фотографии од нашиот посебен ден.": 22.61,
  "Секој момент е важен – заедно ги создаваме": 22.06,
  "спомените што ќе траат засекогаш!": 18.88,
  "КАДЕ СИ? – Создаваме спомени": 18.18,
  "што траат засекогаш…": 12.76,
};

/** The letters of every line, in percent of the card's width; `top` from the block's middle. */
function lineBoxes(id: string, table?: string) {
  const design = printDesign(id);
  return cardRows(design, table).flatMap((row) => {
    if (row.kind === "qr") return [];
    const line = row.size * row.lineHeight;
    // The top fifth of a line is the empty room above its letters.
    const above = line * 0.2;
    return row.lines.map((text, i) => {
      const em = EM[row.kind === "heading" ? `${design.heading!.font}: ${text}` : text];
      if (!em) throw new Error(`Measure the width of „${text}“ and add it to EM`);
      return { text, width: em * row.size, height: line - above, top: row.top + i * line + above };
    });
  });
}

/** The artwork as pixels, in the proportions of a format's paper. */
async function drawArtwork(id: string, format: PrintFormat) {
  const width = 420;
  const height = Math.round((width * FORMAT_MM[format].height) / FORMAT_MM[format].width);
  const svg = renderToStaticMarkup(<PrintDesignArt design={id} />).replace("<svg", `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"`);
  const { data, info } = await sharp(Buffer.from(svg)).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => (y * width + x) * info.channels;
  // The plain background is what stands under the code, in the middle of the card.
  const plain = at(width / 2, Math.round(height * 0.55));
  const isDrawn = (x: number, y: number) => Math.hypot(...[0, 1, 2].map((c) => data[at(x, y) + c] - data[plain + c])) > 26;
  /** How much of a box is drawn on, in percent. */
  return (left: number, top: number, right: number, bottom: number) => {
    let drawn = 0;
    let all = 0;
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(height, Math.ceil(bottom)); y++) {
      for (let x = Math.max(0, Math.floor(left)); x < Math.min(width, Math.ceil(right)); x++) {
        all++;
        if (isDrawn(x, y)) drawn++;
      }
    }
    return { percent: (100 * drawn) / all, width, height };
  };
}

const formats = Object.keys(FORMAT_MM) as PrintFormat[];

describe("the artwork leaves the text of the card free", () => {
  it.each(PRINT_DESIGNS.filter((d) => d.id !== "classic").map((d) => d.id))("%s", async (id) => {
    const { middle } = printDesign(id).theme;
    const under: string[] = [];
    for (const format of formats) {
      const drawnIn = await drawArtwork(id, format);
      const { width, height } = drawnIn(0, 0, 1, 1);
      const unit = width / 100;
      // Only the A6 cards carry a table number.
      for (const table of format === "a6" ? [undefined, "Маса 60"] : [undefined]) {
        for (const box of lineBoxes(id, table)) {
          const half = (box.width / 2 + 1) * unit;
          const top = (middle / 100) * height + box.top * unit;
          const { percent } = drawnIn(width / 2 - half, top, width / 2 + half, top + box.height * unit);
          if (percent > 0.2) under.push(`${format}${table ? ` ${table}` : ""}: „${box.text}“ ${percent.toFixed(1)}%`);
        }
      }
    }
    expect(under).toEqual([]);
  }, 20_000);
});

describe("the page and the downloaded picture place the text by the same rows", () => {
  const design = printDesign("birthday-pink");

  it("the page puts every row where the layout has it", () => {
    const html = renderToStaticMarkup(<AlbumQrPrint guestPath="/e/abc" options={{ format: "a6", count: 1, numbered: true }} eventType="birthday" design={design.id} />);
    const placed = [...html.matchAll(/class="s4-card-(\w+)[^"]*" style="top:calc\(([\d.]+)cqh \+ (-?[\d.]+)cqw\)/g)];
    expect(placed.map(([, name]) => name)).toEqual(["heading", "table", "title", "qr", "cta", "footer"]);
    cardRows(design, "Маса 1").forEach((row, i) => {
      expect(Number(placed[i][2]), row.kind).toBe(design.theme.middle);
      expect(Number(placed[i][3]), row.kind).toBeCloseTo(row.top, 1);
    });
  });

  it.each(formats)("the %s picture draws every line inside its own row", async (format) => {
    const drawn: { text: string; x: number; y: number; font: string }[] = [];
    // Writes the text down instead of drawing it.
    const context = {
      font: "",
      measureText: () => ({ fontBoundingBoxAscent: 0, fontBoundingBoxDescent: 0 }),
      fillText: (text: string, x: number, y: number) => drawn.push({ text, x, y, font: context.font }),
      ...Object.fromEntries(["fillRect", "beginPath", "moveTo", "arcTo", "closePath", "fill", "stroke"].map((name) => [name, () => {}])),
    };
    await drawQrCard({ getContext: () => context } as unknown as HTMLCanvasElement, { format, url: "https://kadesi.mk/e/abc", design });

    const { width, height } = pngSize(format);
    const expected = cardRows(design).flatMap((row) =>
      row.kind === "qr" ? [] : row.lines.map((text, i) => ({ text, top: (design.theme.middle / 100) * height + ((row.top + i * row.size * row.lineHeight) * width) / 100, height: (row.size * row.lineHeight * width) / 100 })),
    );
    expect(drawn.map((d) => d.text)).toEqual(expected.map((e) => e.text));
    drawn.forEach((d, i) => {
      expect(d.x, d.text).toBe(width / 2);
      expect(d.y, d.text).toBeGreaterThan(expected[i].top);
      expect(d.y, d.text).toBeLessThan(expected[i].top + expected[i].height);
    });
    // Slanted on the page, so slanted in the picture.
    expect(drawn.find((d) => d.text.startsWith("Скенирајте"))?.font).toMatch(/^italic /);
  });
});
