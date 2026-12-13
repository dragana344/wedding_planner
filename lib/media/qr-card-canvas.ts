// Client-only: draws the album QR card on a canvas for the PNG download (C5).
// The layout follows the print CSS (components/couple/album-print.css): every
// size is a percent of the card's width, so A6, A5 and A4 look the same. The
// code is drawn module by module on a plain white tile, so it stays sharp at
// any size and scannable on any design background.
import QRCode from "qrcode";
import type { PrintFormat } from "@/lib/media/print-options";
import type { PrintTheme } from "@/lib/media/print-designs";
import { CARD_BODY, CARD_FOOTER, CARD_HEADING, QR_DARK, QR_LIGHT, QR_OPTIONS, QR_TILE_PERCENT, pngSize, wrapText } from "@/lib/media/qr-export";

export type CardCanvasInput = {
  format: PrintFormat;
  url: string;
  theme: PrintTheme;
  /** The design's own heading ("Forever"), with the CSS font-family it is printed in. */
  designHeading?: { text: string; fontFamily: string };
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
  const t = input.theme;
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

  type Block = { height: number; draw: (y: number) => void };
  const blocks: Block[] = [];
  const maxText = 80 * w;
  const text = (content: string, sizeW: number, weight: string, color: string, family: string, lineHeight: number, upper = false, spacing = 0) => {
    const size = sizeW * w;
    ctx.font = `${weight} ${size}px ${family}`;
    ctx.letterSpacing = `${spacing * size}px`;
    const lines = wrapText(content, maxText, (s) => ctx.measureText(s).width);
    blocks.push({
      height: lines.length * size * lineHeight,
      draw: (y) => {
        ctx.font = `${weight} ${size}px ${family}`;
        ctx.letterSpacing = `${spacing * size}px`;
        ctx.fillStyle = color;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        lines.forEach((line, i) => ctx.fillText(upper ? line.toUpperCase() : line, width / 2, y + i * size * lineHeight + (size * (lineHeight - 1)) / 2));
      },
    });
  };
  const gap = (h: number) => blocks.push({ height: h * w, draw: () => {} });
  const SERIF = 'Georgia, "Times New Roman", serif';

  if (input.designHeading) {
    text(input.designHeading.text, t.headingSize, "400", t.accent, input.designHeading.fontFamily, 1.15);
    gap(1);
  }
  text(CARD_HEADING, 3.2, "700", t.accent, SERIF, 1.25, false, 0.06);
  gap(1.7);
  blocks.push({
    height: tile,
    draw: (y) => {
      const x0 = (width - tile) / 2;
      ctx.fillStyle = QR_LIGHT;
      ctx.strokeStyle = t.line;
      ctx.lineWidth = 0.4 * w;
      roundRect(ctx, x0, y, tile, tile, 3 * w);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = QR_DARK;
      const ox = x0 + (tile - codeSize) / 2 + quiet * cell;
      const oy = y + (tile - codeSize) / 2 + quiet * cell;
      for (let r = 0; r < modules; r++) {
        for (let c = 0; c < modules; c++) {
          if (matrix.modules.get(r, c)) ctx.fillRect(Math.round(ox + c * cell), Math.round(oy + r * cell), cell, cell);
        }
      }
    },
  });
  gap(2.5);
  text(CARD_BODY, 2.8, "400", t.text, SERIF, 1.35);
  gap(2);
  text(CARD_FOOTER, 2.5, "700", t.accent, SERIF, 1.3, false, 0.03);

  const total = blocks.reduce((n, b) => n + b.height, 0);
  const top = (t.padTop / 100) * height;
  const bottom = (t.padBottom / 100) * height;
  let y = top + Math.max(0, (height - top - bottom - total) / 2);
  for (const block of blocks) {
    block.draw(y);
    y += block.height;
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
