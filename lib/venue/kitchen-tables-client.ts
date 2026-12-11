// Browser-side read of the restaurant's table-by-table view. No "server-only":
// imported from client components.
import type { KitchenTablesView } from "@/lib/kitchen-tables";

export const KITCHEN_TABLES_ERROR = "Распоредот по маса не можеше да се вчита.";

export async function fetchKitchenTables(eventId: string): Promise<KitchenTablesView> {
  const response = await fetch(`/api/venue/events/${eventId}/kitchen-tables`, { cache: "no-store" });
  if (!response.ok) throw new Error(KITCHEN_TABLES_ERROR);
  const data = (await response.json().catch(() => null)) as { view?: KitchenTablesView } | null;
  if (!data?.view) throw new Error(KITCHEN_TABLES_ERROR);
  return data.view;
}

export const KITCHEN_PDF_ERROR = "PDF-от не можеше да се подготви. Обидете се повторно.";

/**
 * Fetches the PDF and hands it to the browser as a download. A failed
 * response (a JSON error, a redirect to a login page) is never saved as a
 * .pdf: it throws KITCHEN_PDF_ERROR instead.
 */
export async function downloadKitchenTablesPdf(eventId: string): Promise<void> {
  const response = await fetch(kitchenTablesPdfUrl(eventId), { cache: "no-store" }).catch(() => null);
  if (!response || !response.ok || !(response.headers.get("content-type") ?? "").toLowerCase().includes("application/pdf")) {
    throw new Error(KITCHEN_PDF_ERROR);
  }
  const blob = await response.blob();
  const href = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = href;
    a.download = "kujna-po-masa.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(href);
  }
}

export const kitchenTablesPdfUrl = (eventId: string) => `/api/venue/events/${eventId}/kitchen-tables/pdf`;
export const kitchenSheetPrintUrl = (eventId: string) => `/venue/events/${eventId}/print/kitchen`;
export const venuePlanPrintUrl = (eventId: string) => `/venue/events/${eventId}/print/plan`;
