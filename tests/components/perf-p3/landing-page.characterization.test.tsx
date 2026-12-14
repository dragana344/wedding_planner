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

describe("landing page: results and failures (pinned on the old code)", () => {
  beforeEach(seed);

  it("passes the partners on and shows the price section only when there are cards", async () => {
    const el = await settle(Home());
    expect(findAll(el, (e) => e.type === VendorPartnersSection)[0].props.vendors).toEqual([{ id: "p1" }]);
    expect(findAll(el, (e) => e.props?.id === "pricing")).toHaveLength(1);
    data.pricing = [];
    expect(findAll(await settle(Home()), (e) => e.props?.id === "pricing")).toHaveLength(0);
  });

  it("partners failing fails the page with that error", async () => {
    data.partners = new Error("partners down");
    await expect(settle(Home())).rejects.toThrow("partners down");
  });

  it("when both fail, the pricing error is the one that shows", async () => {
    data.pricing = new Error("pricing down");
    data.partners = new Error("partners down");
    await expect(settle(Home())).rejects.toThrow("pricing down");
  });

  it("both reads are made on a good request", async () => {
    await settle(Home());
    expect(names().sort()).toEqual(["partners", "pricing"]);
    expect(calls).toHaveLength(2);
  });
});
