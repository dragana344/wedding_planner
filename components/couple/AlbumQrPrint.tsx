"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Comfortaa, Cormorant_Garamond, Great_Vibes, Marck_Script, Montserrat, Pacifico } from "next/font/google";
import { MAX_PRINT_COUNT, type PrintOptions } from "@/lib/media/print-options";
import { designsFor, printDesign, type PrintDesignId, type PrintFont } from "@/lib/media/print-designs";
import { PrintDesignArt } from "./PrintDesignArt";
import { drawQrCard } from "@/lib/media/qr-card-canvas";
import { CARD_BODY, CARD_FOOTER, CARD_HEADING, FORMAT_MM, QR_DARK, QR_LIGHT, QR_OPTIONS, pageSize, pdfFileName, pngFileName } from "@/lib/media/qr-export";

// Heading fonts. "script" has no Cyrillic: it is only for the Latin words
// "Forever" and "Love". A Macedonian heading in handwriting takes "cursive".
const script = Great_Vibes({ subsets: ["latin"], weight: "400" });
const cursive = Marck_Script({ subsets: ["latin", "cyrillic"], weight: "400" });
const playful = Pacifico({ subsets: ["latin", "cyrillic"], weight: "400" });
const serif = Cormorant_Garamond({ subsets: ["latin", "cyrillic"], weight: "500", style: "italic" });
const sans = Montserrat({ subsets: ["latin", "cyrillic"], weight: "600" });
const hand = Comfortaa({ subsets: ["latin", "cyrillic"], weight: "700" });
const FONTS: Record<PrintFont, { className: string }> = { script, cursive, serif, playful, sans, hand };

function Qr({ svg }: { svg: string | null }) {
  // The SVG is generated here by the qrcode library from our own URL.
  return svg ? <div className="s4-card-qr" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="s4-card-qr" aria-hidden />;
}

/**
 * Printable QR cards for the album (C4, C5): A6 (four per A4 sheet), one A5
 * card or an A4 poster. Print / save as PDF goes through the print dialog
 * (the page size is set for it); the PNG is drawn on a canvas at 300 dpi.
 */
export function AlbumQrPrint({
  guestPath,
  options,
  eventType = "",
  design = "classic",
}: {
  guestPath: string;
  options: PrintOptions;
  /** Which designs the picker offers. */
  eventType?: string;
  design?: PrintDesignId;
}) {
  const [svg, setSvg] = useState<string | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [exporting, setExporting] = useState<"png" | "pdf" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const poster = options.format !== "a6";
  const chosen = printDesign(design);
  const heading = chosen.heading;
  const designed = chosen.id !== "classic";
  const cardClass = `s4-card${designed ? " s4-designed" : ""}`;
  const posterClass = `s4-poster${designed ? " s4-designed" : ""}`;
  // The design's colours and spacing reach the CSS as variables.
  const t = chosen.theme;
  const themeStyle = designed
    ? ({
        "--pd-bg": t.bg,
        "--pd-text": t.text,
        "--pd-accent": t.accent,
        "--pd-line": t.line,
        "--pd-hsize": `${t.headingSize}cqw`,
        "--pd-top": `${t.padTop}cqh`,
        "--pd-bottom": `${t.padBottom}cqh`,
      } as React.CSSProperties)
    : undefined;
  const cardTexts = <p className="s4-card-title">{CARD_HEADING}</p>;
  const title = heading ? <p className={`s4-card-heading ${FONTS[heading.font].className}`}>{heading.text}</p> : null;
  // A designed card keeps its text in one block over the artwork; the classic card is as it was.
  const body = (children: React.ReactNode) => (designed ? <div className="s4-body">{children}</div> : children);

  // After mount: the link's origin is the browser's, like the invitation link.
  useEffect(() => {
    QRCode.toString(`${window.location.origin}${guestPath}`, { type: "svg", ...QR_OPTIONS, color: { dark: QR_DARK, light: QR_LIGHT } })
      .then(setSvg)
      .catch(() => setSvg(null));
  }, [guestPath]);

  /** The card as a 300 dpi canvas, with the design's artwork and fonts as they are on screen. */
  async function renderCard(): Promise<HTMLCanvasElement> {
    await document.fonts?.ready;
    const canvas = document.createElement("canvas");
    const headingEl = root.current?.querySelector<HTMLElement>(".s4-card-heading");
    await drawQrCard(canvas, {
      format: options.format,
      url: `${window.location.origin}${guestPath}`,
      theme: chosen.theme,
      designHeading: heading && headingEl ? { text: heading.text, fontFamily: getComputedStyle(headingEl).fontFamily } : undefined,
      artSvg: designed ? (root.current?.querySelector(".s4-art")?.outerHTML ?? null) : null,
    });
    return canvas;
  }

  function save(blob: Blob, fileName: string) {
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  }

  async function exportCard(kind: "png" | "pdf") {
    setExportError(null);
    setExporting(kind);
    try {
      const canvas = await renderCard();
      if (kind === "png") {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("no png");
        save(blob, pngFileName(options.format));
      } else {
        // A print-ready PDF: the card fills one page of exactly its paper size. Loaded on demand (large).
        const { Document, Image, Page, pdf } = await import("@react-pdf/renderer");
        const { width, height } = FORMAT_MM[options.format];
        const pt = (mm: number) => (mm * 72) / 25.4;
        const blob = await pdf(
          <Document title="QR картичка за албумот">
            <Page size={[pt(width), pt(height)]} style={{ padding: 0 }}>
              {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an <img> */}
              <Image src={canvas.toDataURL("image/png")} style={{ width: "100%", height: "100%" }} />
            </Page>
          </Document>,
        ).toBlob();
        save(blob, pdfFileName(options.format));
      }
    } catch {
      setExportError("Не успеа преземањето. Обидете се повторно или користете „Печати“.");
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="s4-print" ref={root}>
      {/* The print dialog takes its paper from here: A4 for the sheet of A6 cards and the poster, A5 for one A5 card. */}
      <style>{`@media print { @page { size: ${pageSize(options.format)}; margin: 0; } }`}</style>
      {/* Every choice shows its result at once: changing a field reloads the cards, so there is no "show" button. */}
      <form className="s4-print-controls" method="get" onChange={(e) => e.target instanceof HTMLSelectElement && e.currentTarget.requestSubmit()}>
        <label>
          <span>Формат</span>
          <select className="fld" name="format" defaultValue={options.format}>
            <option value="a6">Картички А6 (4 на лист А4)</option>
            <option value="a5">Картичка А5</option>
            <option value="a4">Постер А4</option>
          </select>
        </label>
        <label>
          <span>Дизајн</span>
          <select className="fld" name="design" defaultValue={design}>
            {designsFor(eventType).map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Колку картички</span>
          <input className="fld" type="number" name="count" min={1} max={MAX_PRINT_COUNT} defaultValue={options.count} disabled={poster} onBlur={(e) => e.target.value !== String(options.count) && e.target.form?.requestSubmit()} />
        </label>
        <label>
          <span>Број на маса</span>
          <select className="fld" name="numbered" defaultValue={options.numbered ? "1" : ""} disabled={poster}>
            <option value="">Без број</option>
            <option value="1">На секоја картичка</option>
          </select>
        </label>
        <button className="btn btn-gold s4-print-main" type="button" aria-expanded={actionsOpen} onClick={() => setActionsOpen((o) => !o)}>
          Преземи или печати
        </button>
      </form>
      {actionsOpen && (
        <div className="s4-print-actions">
          <button className="btn btn-gold" type="button" disabled={exporting !== null} onClick={() => void exportCard("png")}>
            {exporting === "png" ? "Се подготвува…" : "Преземи PNG"}
          </button>
          <button className="btn btn-gold" type="button" disabled={exporting !== null} onClick={() => void exportCard("pdf")}>
            {exporting === "pdf" ? "Се подготвува…" : "Преземи PDF"}
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => window.print()}>
            Печати
          </button>
          <p className="s4-print-hint">
            Сликата и PDF-от се во избраната големина ({FORMAT_MM[options.format].label}), една картичка. „Печати“ ги печати сите картички од страницата: во прозорецот ставете „Маргини: Нема“ и „Размер: 100%“. Кодот е на бела плочка и се скенира на секоја позадина.
          </p>
          {exportError && (
            <p className="s4-error" role="alert">
              {exportError}
            </p>
          )}
        </div>
      )}

      {poster ? (
        <section className={`${posterClass} is-${options.format}`} style={themeStyle}>
          <PrintDesignArt design={design} />
          {body(
            <>
              {title}
              {cardTexts}
              <Qr svg={svg} />
              <p className="s4-card-cta">{CARD_BODY}</p>
              <p className="s4-card-footer">{CARD_FOOTER}</p>
            </>,
          )}
        </section>
      ) : (
        <div className="s4-sheet">
          {Array.from({ length: options.count }, (_, i) => (
            <section key={i} className={cardClass} style={themeStyle}>
              <PrintDesignArt design={design} />
              {body(
                <>
                  {title}
                  {options.numbered && <p className="s4-card-table">Маса {i + 1}</p>}
                  {cardTexts}
                  <Qr svg={svg} />
                  <p className="s4-card-cta">{CARD_BODY}</p>
                  <p className="s4-card-footer">{CARD_FOOTER}</p>
                </>,
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
