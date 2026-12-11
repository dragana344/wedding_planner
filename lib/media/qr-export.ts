// The album QR card: its texts, sizes and the settings that keep the code
// scannable, shared by the print page and the PNG export (C4, C5). Pure, so
// it is unit tested; the canvas drawing lives in qr-card-canvas.ts.
import type { PrintFormat } from "@/lib/media/print-options";

export const CARD_HEADING = "СПОДЕЛЕТЕ ГИ ВАШИТЕ СПОМЕНИ СО НАС!";
export const CARD_BODY =
  "Скенирајте го QR-кодот и споделете ги вашите фотографии од нашиот посебен ден. Секој момент е важен – заедно ги создаваме спомените што ќе траат засекогаш!";
export const CARD_FOOTER = "КАДЕ СИ? – Создаваме спомени што траат засекогаш…";

/**
 * How the code is generated. Level H survives a scuffed or partly covered
 * print (about 30 % of the code can be lost); the quiet zone is the 4
 * modules the QR standard asks for. The code always sits on a plain white
 * tile, dark on light, whatever the card's own background is.
 */
export const QR_OPTIONS = { errorCorrectionLevel: "H", margin: 4 } as const;
export const QR_DARK = "#000000";
export const QR_LIGHT = "#ffffff";

/** The smallest the code (quiet zone included) may be printed. */
export const MIN_QR_MM = 30;

export const FORMAT_MM: Record<PrintFormat, { width: number; height: number; label: string }> = {
  a6: { width: 105, height: 148, label: "А6" },
  a5: { width: 148, height: 210, label: "А5" },
  a4: { width: 210, height: 297, label: "А4" },
};

/** CSS page size for the print dialog: A6 cards are laid out on an A4 sheet, the others fill their own page. */
export function pageSize(format: PrintFormat): "A4" | "A5" {
  return format === "a5" ? "A5" : "A4";
}

/** Width of the white QR tile, in percent of the card width (the print CSS uses the same). */
export const QR_TILE_PERCENT = 40;

/** The printed width of the QR tile for a format, in millimetres. */
export function qrTileMm(format: PrintFormat): number {
  return (FORMAT_MM[format].width * QR_TILE_PERCENT) / 100;
}

/** Pixels per millimetre for the PNG export (300 dpi), so a card prints at its real size. */
export const PNG_PX_PER_MM = 300 / 25.4;

export function pngSize(format: PrintFormat): { width: number; height: number } {
  const { width, height } = FORMAT_MM[format];
  return { width: Math.round(width * PNG_PX_PER_MM), height: Math.round(height * PNG_PX_PER_MM) };
}

export function pngFileName(format: PrintFormat): string {
  return `qr-kod-album-${format}.png`;
}

export function pdfFileName(format: PrintFormat): string {
  return `qr-kod-album-${format}.pdf`;
}

/** Greedy word wrap; `measure` is the width of a string (ctx.measureText in the browser). */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}
