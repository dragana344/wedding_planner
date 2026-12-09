import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getEventSummary } from "@/lib/couple/dashboard";
import { getEventFeatures } from "@/lib/entitlements/server";
import { FEATURE_KEYS } from "@/lib/entitlements/features";
import { CoupleShell } from "@/components/couple/shell/CoupleShell";
import { dotsFor, loadCoupleMarks } from "@/lib/couple/change-marks";
import { getEventBranding } from "@/lib/venue/branding";
import { COUPLE_ACCESS_PHASE_HEADER, COUPLE_VENUE_READ_ONLY_HEADER } from "@/lib/couple/access";
import "@/app/venue/panel.css";
import "@/app/couple/mobile-couple.css";
// The ivory/gold page look (.cs-page: tokens, sprig header, cs-card) for every couple page.
import "@/components/seating/couple-seating.css";
import "@/app/couple/couple-look.css";

// Private area: keep out of search engines (COMP-004).
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function CoupleLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const eventId = requestHeaders.get("x-couple-event-id");
  if (!eventId) redirect("/couple/login");
  // Set by proxy.ts from the validated session; closed events never get here.
  const phase = requestHeaders.get(COUPLE_ACCESS_PHASE_HEADER) === "memories" ? "memories" : "active";
  // Group E decision 4: the venue is read-only, so the couple's panel is too.
  const venueReadOnly = requestHeaders.get(COUPLE_VENUE_READ_ONLY_HEADER) === "1";

  const [summary, features, brand, dots] = await Promise.all([
    getEventSummary(eventId),
    getEventFeatures(eventId),
    getEventBranding(eventId),
    // The dots are a hint: if they cannot be computed the pages still work.
    loadCoupleMarks(eventId)
      .then(dotsFor)
      .catch((e) => {
        console.error("Could not compute the change dots", e);
        return undefined;
      }),
  ]);
  const lockedFeatures = FEATURE_KEYS.filter((k) => !features[k].enabled);

  return (
    <CoupleShell
      coupleNames={summary.couple_names}
      eventDate={summary.event_date}
      // Project B §3: a mini-event never gets a seating editor — no "Распоред" nav item.
      rooms={summary.seating_mode === "mini" ? [] : summary.rooms}
      lockedFeatures={lockedFeatures}
      dots={dots}
      brand={brand}
      access={{ phase, end: summary.access_end, cancelled: summary.status === "cancelled", isWedding: summary.event_type === "wedding", venueReadOnly }}
    >
      {children}
    </CoupleShell>
  );
}
