import { FEATURES } from "@/lib/entitlements/features";

export type PlanFeatures = Record<string, { enabled: boolean; limit: number | null }>;

/** What a venue would no longer have after moving between two levels: features switched off and lower limits. */
export function planLosses(from: PlanFeatures, to: PlanFeatures): string[] {
  const losses: string[] = [];
  for (const { key, label, kind } of FEATURES) {
    const before = from[key];
    if (!before?.enabled) continue;
    const after = to[key];
    if (!after?.enabled) {
      losses.push(label);
      continue;
    }
    // A null limit is "no limit".
    if (kind === "limit" && after.limit !== null && (before.limit === null || after.limit < before.limit)) {
      losses.push(`${label} (${before.limit ?? "без лимит"} → ${after.limit})`);
    }
  }
  return losses;
}
