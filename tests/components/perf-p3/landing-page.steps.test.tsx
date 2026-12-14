/* eslint-disable @typescript-eslint/no-unused-vars -- the mock block is shared by the characterization and steps files */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { calls, data, findAll, names, resetWorld, run, settle } from "./world";

vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/components/RecoveryRedirect", () => ({ RecoveryRedirect: () => null }));
vi.mock("@/components/marketing/ContactForm", () => ({ ContactForm: () => null }));
vi.mock("@/components/marketing/MarketingNav", () => ({ MarketingNav: () => null }));
vi.mock("@/components/marketing/BrandLogo", () => ({ LogoMark: () => null, Wordmark: () => null }));
vi.mock("@/components/marketing/DashboardPreview", () => ({ DashboardPreview: () => null }));
vi.mock("@/components/marketing/MarketingFooter", () => ({ MarketingFooter: () => null }));
vi.mock("@/components/marketing/VendorPartnersSection", () => ({ VendorPartnersSection: () => null }));
vi.mock("@/lib/marketing/pricing", async () => {
  const w = await import("./world");
  return { getPricingCards: () => w.read("pricing") };
});
vi.mock("@/lib/vendor-partners/partners", async () => {
  const w = await import("./world");
  return { listVendorPartners: () => w.read("partners") };
});

import Home from "@/app/page";
import { VendorPartnersSection } from "@/components/marketing/VendorPartnersSection";

const CARD = { id: "c1", name: "Основен", price: "1.500 ден", period: "/ месечно", features: ["a"], featured: false };
function seed() {
  resetWorld();
  Object.assign(data, { pricing: [CARD], partners: [{ id: "p1" }] });
}

describe("landing page: sequential steps", () => {
  beforeEach(seed);

  it("two independent reads", async () => {
    const r = await run(Home());
    expect(r.ok).toBe(true);
    expect({ reads: calls.length, steps: r.steps }).toEqual({ reads: 2, steps: 1 });
  });
});
