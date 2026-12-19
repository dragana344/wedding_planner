import { describe, expect, it } from "vitest";
import { planLosses } from "@/lib/entitlements/plan-diff";
import { FEATURES } from "@/lib/entitlements/features";

const label = (key: string) => FEATURES.find((f) => f.key === key)!.label;
const on = (limit: number | null = null) => ({ enabled: true, limit });
const off = { enabled: false, limit: null };

describe("planLosses (T3.1)", () => {
  it("names every feature that is switched off or missing on the new level", () => {
    expect(planLosses({ reports: on(), venue_branding: on() }, { reports: off })).toEqual(
      FEATURES.filter((f) => ["reports", "venue_branding"].includes(f.key)).map((f) => f.label),
    );
  });

  it("names a lower limit, also when there was none before", () => {
    expect(planLosses({ max_rooms: on(), storage_gb: on(20) }, { max_rooms: on(2), storage_gb: on(5) }).sort()).toEqual(
      [`${label("max_rooms")} (без лимит → 2)`, `${label("storage_gb")} (20 → 5)`].sort(),
    );
  });

  it("is empty for the same level, a higher limit, no limit, or what was off before", () => {
    expect(planLosses({ max_rooms: on(2) }, { max_rooms: on(2) })).toEqual([]);
    expect(planLosses({ max_rooms: on(2), storage_gb: on(5), reports: off }, { max_rooms: on(), storage_gb: on(20) })).toEqual([]);
  });
});
