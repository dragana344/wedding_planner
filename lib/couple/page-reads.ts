import "server-only";
import { cache } from "react";
import { getEventSummary } from "@/lib/couple/dashboard";
import { getEventFeatures } from "@/lib/entitlements/server";

// The couple layout and the dashboard page both need the event summary and the
// package features for the same render. cache() shares one read between them
// for that request only (nothing is kept across requests or users).
//
// Only the layout and the page import these. The lib functions themselves stay
// uncached, so server actions and API routes always read fresh after a write.
export const getEventSummaryOnce = cache(getEventSummary);
export const getEventFeaturesOnce = cache(getEventFeatures);
