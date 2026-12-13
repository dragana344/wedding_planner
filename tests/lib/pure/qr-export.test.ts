import { describe, it, expect } from "vitest";
import QRCode from "qrcode";
import {
  CARD_BODY, CARD_FOOTER, CARD_HEADING, FORMAT_MM, MIN_QR_MM, QR_DARK, QR_LIGHT, QR_OPTIONS, QR_TILE_PERCENT,
  pageSize, pngFileName, pngSize, qrTileMm, wrapText,
} from "@/lib/media/qr-export";

// C5: the album QR must scan on every card size and design.

describe("QR options", () => {
  it("uses a high error correction level and the 4-module quiet zone", () => {
    expect(["H", "Q"]).toContain(QR_OPTIONS.errorCorrectionLevel);
    expect(QR_OPTIONS.margin).toBeGreaterThanOrEqual(4);
  });

  it("is black on white, whatever the card's background", () => {
    expect(QR_DARK).toBe("#000000");
    expect(QR_LIGHT).toBe("#ffffff");
  });

  it("really generates the code at that level, with the quiet zone inside the svg", async () => {
    const url = "https://kadesi.mk/e/abcdefghijklmnopqrstuvwx";
    const modules = QRCode.create(url, { errorCorrectionLevel: QR_OPTIONS.errorCorrectionLevel }).modules.size;
    const svg = await QRCode.toString(url, { type: "svg", ...QR_OPTIONS, color: { dark: QR_DARK, light: QR_LIGHT } });
    expect(svg).toContain(`viewBox="0 0 ${modules + 2 * QR_OPTIONS.margin} ${modules + 2 * QR_OPTIONS.margin}"`);
    expect(svg).toContain("#ffffff");
  });
});

describe("print sizes", () => {
  it("prints the code at least 30 mm wide on every format", () => {
    for (const format of Object.keys(FORMAT_MM) as (keyof typeof FORMAT_MM)[]) {
      expect(qrTileMm(format), format).toBeGreaterThanOrEqual(MIN_QR_MM);
    }
    expect(QR_TILE_PERCENT).toBeGreaterThanOrEqual(40);
  });

  it("exports PNGs at 300 dpi in the paper's proportions", () => {
    expect(pngSize("a4")).toEqual({ width: 2480, height: 3508 });
    expect(pngSize("a5")).toEqual({ width: 1748, height: 2480 });
    expect(pngSize("a6")).toEqual({ width: 1240, height: 1748 });
    expect(pngFileName("a5")).toBe("qr-kod-album-a5.png");
  });

  it("asks the print dialog for A5 paper only for the A5 card", () => {
    expect(pageSize("a5")).toBe("A5");
    expect(pageSize("a6")).toBe("A4");
    expect(pageSize("a4")).toBe("A4");
  });
});

describe("card text", () => {
  it("is the agreed Macedonian copy", () => {
    expect(CARD_HEADING).toBe("СПОДЕЛЕТЕ ГИ ВАШИТЕ СПОМЕНИ СО НАС!");
    expect(CARD_BODY.startsWith("Скенирајте го QR-кодот")).toBe(true);
    expect(CARD_FOOTER).toBe("КАДЕ СИ? – Создаваме спомени што траат засекогаш…");
  });

  it("wraps words greedily to the given width", () => {
    const measure = (s: string) => s.length;
    expect(wrapText("aa bb cc dd", 5, measure)).toEqual(["aa bb", "cc dd"]);
    expect(wrapText("verylongword x", 5, measure)).toEqual(["verylongword", "x"]);
    expect(wrapText("", 5, measure)).toEqual([]);
  });
});
