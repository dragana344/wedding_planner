import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { FEATURE_KEYS, type FeatureMap } from "@/lib/entitlements/features";

// The plan's own line already says two limits ("100 GB", "чување 60 дена"): the list under
// it repeated them as "Простор за фотографии (GB): 100" and "Чување на фотографии (денови): 60".
const map = (over: Partial<FeatureMap>): FeatureMap => ({
  ...(Object.fromEntries(FEATURE_KEYS.map((k) => [k, { enabled: true, limit: null }])) as FeatureMap),
  ...over,
});

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-couple-event-id": "e1" }) }));
vi.mock("@/lib/couple/step-flow-server", () => ({ getStepFlow: vi.fn(async () => []) }));
vi.mock("@/lib/entitlements/packages", () => ({
  getCouplePackage: vi.fn(async () => ({ venueName: "Сала Езеро", venuePhone: null, venueEmail: null, activePackageId: null })),
  listPackagesForDisplay: vi.fn(async () => [
    {
      id: "p1",
      name: "START",
      description: "Бесплатно, го обезбедува ресторанот. Фото и видео се чуваат 15 дена.",
      features: map({ storage_gb: { enabled: true, limit: 5 }, photo_retention_days: { enabled: true, limit: 15 } }),
    },
    {
      id: "p2",
      name: "PREMIUM",
      description: "20 GB · 2.000 ден. · чување 30 дена",
      features: map({ storage_gb: { enabled: true, limit: 20 }, photo_retention_days: { enabled: true, limit: 30 } }),
    },
    {
      id: "p3",
      name: "ULTRA",
      description: "120 GB · 6.000 ден. · тематски албуми",
      features: map({ storage_gb: { enabled: true, limit: 20 }, photo_retention_days: { enabled: true, limit: 60 } }),
    },
  ]),
}));

import PackagesPage from "@/app/couple/(protected)/packages/page";

describe("packages page: a limit is said once", () => {
  it("leaves out what the package's own line says, and keeps what it does not say", async () => {
    render(await PackagesPage());
    const card = (name: string) => within(screen.getByRole("heading", { level: 2, name }).closest("article")!);

    expect(card("PREMIUM").getByText("20 GB")).toBeInTheDocument();
    expect(card("PREMIUM").getByText("Чување 30 дена")).toBeInTheDocument();
    expect(card("PREMIUM").queryByText(/Простор за фотографии/)).toBeNull();
    expect(card("PREMIUM").queryByText(/Чување на фотографии/)).toBeNull();

    // The free one says the days in a sentence, and not the space.
    expect(card("START").queryByText(/Чување на фотографии/)).toBeNull();
    expect(card("START").getByText("Простор за фотографии (GB): 5")).toBeInTheDocument();

    // "120 GB" is not "20 GB"; and nothing about the days is said there.
    expect(card("ULTRA").getByText("Чување на фотографии (денови): 60")).toBeInTheDocument();
    // The comparison below still has every limit.
    expect(screen.getAllByRole("rowheader", { name: "Простор за фотографии (GB)" })).toHaveLength(1);
  });
});
