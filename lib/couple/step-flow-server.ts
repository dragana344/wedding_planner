import "server-only";
import { getEventSummary, type CoupleEventSummary } from "@/lib/couple/dashboard";
import { getEventFeatures } from "@/lib/entitlements/server";
import { FEATURE_KEYS } from "@/lib/entitlements/features";
import { buildStepFlow, type StepFlowItem } from "@/lib/couple/step-flow";

/** The step flow for an event (for the StepBar on a step page). Pass the summary when the page already has it. */
export async function getStepFlow(eventId: string, summary?: CoupleEventSummary): Promise<StepFlowItem[]> {
  const [s, features] = await Promise.all([summary ? Promise.resolve(summary) : getEventSummary(eventId), getEventFeatures(eventId)]);
  return buildStepFlow({
    rooms: s.seating_mode === "mini" ? [] : s.rooms,
    isWedding: s.event_type === "wedding",
    lockedFeatures: FEATURE_KEYS.filter((k) => !features[k].enabled),
  });
}
