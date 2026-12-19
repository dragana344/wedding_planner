import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { planLosses, type PlanFeatures } from "@/lib/entitlements/plan-diff";

// T3.1 (0240): every price card has a plan of that name with the limits the
// card and the site's questions state, and a dearer level never has less.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

async function plan(name: string) {
  const { data, error } = await admin.from("plans").select("is_public, is_default, plan_features(feature_key, enabled, limit_value)").eq("name", name).single();
  if (error) throw error;
  const features: PlanFeatures = Object.fromEntries(data.plan_features.map((f) => [f.feature_key, { enabled: f.enabled, limit: f.limit_value }]));
  return { ...data, features };
}

describe("plans behind the price cards (0240)", () => {
  it("has a full plan for every card, not offered to couples and not the default", async () => {
    const { data: cards } = await admin.from("pricing_cards").select("name");
    expect(cards!.length).toBeGreaterThan(0);
    for (const { name } of cards!) {
      const p = await plan(name);
      expect(Object.keys(p.features), name).toHaveLength(28);
      expect([p.is_public, p.is_default], name).toEqual([false, false]);
    }
  });

  it("gives the limits the site states", async () => {
    const limits = async (name: string) => {
      const { features: f } = await plan(name);
      return [f.max_rooms.limit, f.max_active_events.limit, f.max_guests.limit, f.storage_gb.limit, f.photo_retention_days.limit];
    };
    expect(await limits("Пробен")).toEqual([1, 1, 30, 5, 15]);
    expect(await limits("Основен")).toEqual([2, null, null, 5, 15]);
    expect(await limits("Про")).toEqual([null, null, null, 20, 30]);
    expect(await limits("Премиум")).toEqual([null, null, null, 100, 60]);
  });

  it("a dearer level loses nothing the cheaper one has", async () => {
    for (const [from, to] of [["Пробен", "Основен"], ["Основен", "Про"], ["Про", "Премиум"]]) {
      expect(planLosses((await plan(from)).features, (await plan(to)).features), `${from} → ${to}`).toEqual([]);
    }
  });

  it("PREMIUM keeps the reports and the branding Стандарден has", async () => {
    const { features } = await plan("PREMIUM");
    expect([features.reports.enabled, features.venue_branding.enabled]).toEqual([true, true]);
  });

  it("no card promises something that is not there yet", async () => {
    const { data: cards } = await admin.from("pricing_cards").select("features");
    expect(cards!.flatMap((c) => c.features).join(" ")).not.toMatch(/наскоро/i);
  });
});
