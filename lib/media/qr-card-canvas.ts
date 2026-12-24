// Client-only: draws the album QR card on a canvas for the PNG download (C5).
// The rows are the print page's own (qr-card-layout.ts): every size is a
// percent of the card's width, so A6, A5 and A4 look the same. The code is
// drawn module by module on a plain white tile, so it stays sharp at any size
// and scannable on any design background.
import QRCode from "qrcode";
import type { PrintFormat } from "@/lib/media/print-options";
import type { PrintDesign } from "@/lib/media/print-designs";
import { QR_BORDER, cardRows } from "@/lib/media/qr-card-layout";
import { QR_DARK, QR_LIGHT, QR_OPTIONS, QR_TILE_PERCENT, pngSize } from "@/lib/media/qr-export";

export type CardCanvasInput = {
  format: PrintFormat;
  url: string;
  design: PrintDesign;
  /** The CSS font-family the design's own heading ("Forever") is printed in. */
  headingFont?: string;
  /** The card's artwork (the `.s4-art` SVG), drawn behind the text. */
  artSvg?: string | null;
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image failed"));
    img.src = src;
  });
}

export async function drawQrCard(canvas: HTMLCanvasElement, input: CardCanvasInput): Promise<void> {
  const { width, height } = pngSize(input.format);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  const t = input.design.theme;
  const w = width / 100; // one percent of the card's width

  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, width, height);
  if (input.artSvg) {
    try {
      const svg = input.artSvg.includes("xmlns") ? input.artSvg : input.artSvg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
      const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      ctx.drawImage(img, 0, 0, width, height);
    } catch {
      // The card is still complete without its artwork.
    }
  }

  const matrix = QRCode.create(input.url, { errorCorrectionLevel: QR_OPTIONS.errorCorrectionLevel });
  const modules = matrix.modules.size;
  const tile = (QR_TILE_PERCENT / 100) * width;
  const pad = 3 * w;
  const qr = tile - 2 * pad;
  const quiet = QR_OPTIONS.margin;
  const cell = Math.floor(qr / (modules + 2 * quiet)); // whole pixels: sharp edges
  const codeSize = cell * (modules + 2 * quiet);

  const SERIF = 'Georgia, "Times New Roman", serif';
  const FONT = {
    heading: { font: `400 1px ${input.headingFont ?? SERIF}`, color: t.accent, spacing: 0 },
    table: { font: `italic 400 1px ${SERIF}`, color: t.accent, spacing: 0 },
    title: { font: `700 1px ${SERIF}`, color: t.accent, spacing: 0.06 },
    body: { font: `italic 400 1px ${SERIF}`, color: t.text, spacing: 0 },
    footer: { font: `700 1px ${SERIF}`, color: t.accent, spacing: 0.03 },
  };
  const middle = (t.middle / 100) * height;
  for (const row of cardRows(input.design)) {
    const y = middle + row.top * w;
    if (row.kind === "qr") {
      drawTile(y);
      continue;
    }
    const { font, color, spacing } = FONT[row.kind];
    const size = row.size * w;
    ctx.font = font.replace("1px", `${size}px`);
    ctx.letterSpacing = `${spacing * size}px`;
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    // The baseline where a line box of this height puts it.
    const m = ctx.measureText(row.lines[0]);
    const base = (row.lineHeight * size + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
    row.lines.forEach((line, i) => ctx.fillText(line, width / 2, y + i * size * row.lineHeight + base));
  }

  function drawTile(y: number) {
    if (!ctx) return;
    const x0 = (width - tile) / 2;
    const y0 = y + QR_BORDER * w;
    ctx.fillStyle = QR_LIGHT;
    ctx.strokeStyle = t.line;
    ctx.lineWidth = QR_BORDER * w;
    const half = ctx.lineWidth / 2;
    roundRect(ctx, x0 - half, y0 - half, tile + 2 * half, tile + 2 * half, 3 * w);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = QR_DARK;
    const ox = x0 + (tile - codeSize) / 2 + quiet * cell;
    const oy = y0 + (tile - codeSize) / 2 + quiet * cell;
    for (let r = 0; r < modules; r++) {
      for (let c = 0; c < modules; c++) {
        if (matrix.modules.get(r, c)) ctx.fillRect(Math.round(ox + c * cell), Math.round(oy + r * cell), cell, cell);
      }
    }
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
