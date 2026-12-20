"use client";

import { useEffect, useState } from "react";
import "@/components/venue/print/kitchen.css";
import { KitchenTablesBody } from "@/components/venue/print/KitchenTables";
import type { KitchenTablesView } from "@/lib/kitchen-tables";
import { downloadKitchenTablesPdf, fetchKitchenTables, KITCHEN_PDF_ERROR, KITCHEN_TABLES_ERROR, kitchenSheetPrintUrl, venuePlanPrintUrl } from "@/lib/venue/kitchen-tables-client";

/**
 * "Распоред по маса за кујна": for the restaurant, only how many seats each
 * table has and which menu goes to which seat. No guest names, phones,
 * answers or allergies with names — the venue is never given those.
 */
export function KitchenTablesSection({ eventId }: { eventId: string }) {
  const [view, setView] = useState<KitchenTablesView | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");

  async function downloadPdf() {
    setPdfBusy(true);
    setPdfError("");
    try {
      await downloadKitchenTablesPdf(eventId);
    } catch {
      setPdfError(KITCHEN_PDF_ERROR);
    } finally {
      setPdfBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetchKitchenTables(eventId)
      .then((v) => {
        if (!cancelled) {
          setView(v);
          setError("");
        }
      })
      .catch(() => {
        if (!cancelled) setError(KITCHEN_TABLES_ERROR);
      });
    return () => {
      cancelled = true;
    };
  }, [eventId, attempt]);

  return (
    <fieldset className="ev-fieldset" aria-label="Распоред по маса за кујна">
      <legend className="lab-s">Распоред по маса за кујна</legend>
      <p className="ev-hint" style={{ margin: "0 0 8px" }}>
        Само кое столче на која маса со кое мени се носи - без имиња на гости. Масите се означени со број („Маса 4“); „Скица на масите“ го покажува распоредот на салата со броевите.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <a className="btn btn-sm" href={kitchenSheetPrintUrl(eventId)} target="_blank" rel="noreferrer">
          Печати лист за кујна
        </a>
        <a className="btn btn-sm" href={venuePlanPrintUrl(eventId)} target="_blank" rel="noreferrer">
          Скица на масите
        </a>
        <button type="button" className="btn btn-sm" onClick={downloadPdf} disabled={pdfBusy}>
          Преземи PDF по маса
        </button>
      </div>
      {pdfError ? (
        <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "0 0 8px" }}>
          {pdfError}
        </p>
      ) : null}
      {error ? (
        <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>
          {error}{" "}
          <button type="button" className="btn btn-sm" onClick={() => setAttempt((n) => n + 1)}>
            Обиди се повторно
          </button>
        </p>
      ) : !view ? (
        <p className="ev-hint">Се вчитува…</p>
      ) : (
        <KitchenTablesBody view={view} />
      )}
    </fieldset>
  );
}
