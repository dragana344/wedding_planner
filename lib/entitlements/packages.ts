import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { toFeatureMap } from "@/lib/entitlements/server";
import type { FeatureMap } from "@/lib/entitlements/features";

export type PackageForDisplay = {
  id: string;
  name: string;
  description: string | null;
  features: FeatureMap;
};

type PlanRow = {
  id: string;
  name: string;
  description: string | null;
  plan_features: { feature_key: string; enabled: boolean; limit_value: number | null }[] | null;
};

/**
 * Plans for the couple-facing read-only packages page (admin dashboard spec
 * §4.4 / E3). Only plans marked `is_public` (0052) are returned — the
 * default plan, any admin-negotiated custom plan, and test fixtures are
 * platform-internal and must never leak to a couple just because a `plans`
 * row exists (review ruling on tasks 2.8/2.9). Ordered by sort_order, then
 * name for a stable order among equal sort_order values.
 */
export async function listPackagesForDisplay(): Promise<PackageForDisplay[]> {
  const { data, error } = await createServiceRoleClient()
    .from("plans")
    .select("id, name, description, plan_features(feature_key, enabled, limit_value)")
    .eq("is_public", true)
    .order("sort_order")
    .order("name");
  if (error) throw error;

  return ((data ?? []) as PlanRow[]).map((plan) => ({
    id: plan.id,
    name: plan.name,
    description: plan.description,
    features: toFeatureMap(plan.plan_features ?? []),
  }));
}

/** The couple's own package and who to ask for another one. */
export interface CouplePackage {
  venueName: string;
  venuePhone: string | null;
  venueEmail: string | null;
  /** The venue's plan, when it is one of the listed ones; null for an internal or negotiated plan, whose name is not shown. */
  activePackageId: string | null;
}

export async function getCouplePackage(eventId: string, packages: { id: string }[]): Promise<CouplePackage> {
  const { data, error } = await createServiceRoleClient()
    .from("events")
    .select("venues(name, phone, contact_email, plan_id)")
    .eq("id", eventId)
    .single();
  if (error) throw error;
  const venue = data.venues as unknown as { name: string; phone: string | null; contact_email: string | null; plan_id: string } | null;
  return {
    venueName: venue?.name ?? "",
    venuePhone: venue?.phone?.trim() || null,
    venueEmail: venue?.contact_email?.trim() || null,
    activePackageId: packages.some((p) => p.id === venue?.plan_id) ? venue!.plan_id : null,
  };
}
