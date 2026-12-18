import "server-only";
import { headers } from "next/headers";
import { COUPLE_ACCESS_PHASE_HEADER, COUPLE_VENUE_READ_ONLY_HEADER } from "@/lib/couple/access";

/**
 * Whose couple page this is, and whether it may only be looked at: after the
 * event ("memories") or while the venue is read-only. A page in that state
 * must not write to the database just by being opened; the shell shows the
 * banner that says why. Both headers come from proxy.ts, never the browser.
 */
export async function couplePageAccess(): Promise<{ eventId: string; readOnly: boolean }> {
  const h = await headers();
  return {
    eventId: h.get("x-couple-event-id")!,
    readOnly: h.get(COUPLE_ACCESS_PHASE_HEADER) === "memories" || h.get(COUPLE_VENUE_READ_ONLY_HEADER) === "1",
  };
}
