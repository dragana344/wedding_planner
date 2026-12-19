import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { FEATURES, FEATURE_KEYS, type FeatureMap } from "@/lib/entitlements/features";

function fullMap(overrides: Partial<FeatureMap>): FeatureMap {
  const base = Object.fromEntries(FEATURE_KEYS.map((k) => [k, { enabled: true, limit: null }])) as FeatureMap;
  return { ...base, ...overrides };
}

// The page reads the event id from the request.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-couple-event-id": "e1" }) }));
vi.mock("@/lib/couple/step-flow-server", () => ({ getStepFlow: vi.fn(async () => []) }));
const couplePackage = vi.hoisted(() => vi.fn());

vi.mock("@/lib/entitlements/packages", () => ({
  getCouplePackage: couplePackage,
  listPackagesForDisplay: vi.fn(async () => [
    {
      id: "p1",
      name: "START",
      description: "Бесплатно, го обезбедува ресторанот. Фото и видео се чуваат 15 дена.",
      features: fullMap({
        budget: { enabled: false, limit: 0 },
        max_guests: { enabled: true, limit: 150 },
      }),
    },
    {
      id: "p2",
      name: "PREMIUM",
      description: "20 GB · 2.000 ден. · чување 30 дена · преземање во оригинален квалитет",
      features: fullMap({
        budget: { enabled: true, limit: null },
        max_guests: { enabled: true, limit: null },
      }),
    },
  ]),
}));

import PackagesPage from "@/app/couple/(protected)/packages/page";

const VENUE = { venueName: "Сала Езеро", venuePhone: "+389 70 123 456", venueEmail: "sala@example.mk", activePackageId: "p2" };
beforeEach(() => {
  couplePackage.mockReset();
  couplePackage.mockResolvedValue(VENUE);
});

describe("packages page (couple, read-only)", () => {
  it("lists every package with its description and feature marks, and no payment UI", async () => {
    render(await PackagesPage());

    expect(screen.getByText("START")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "PREMIUM" })).toBeInTheDocument();
    expect(screen.getByText(/Бесплатно, го обезбедува ресторанот/)).toBeInTheDocument();
    expect(screen.getByText(/20 GB · 2.000 ден/)).toBeInTheDocument();

    // switch-kind feature: locked on START, unlocked on PREMIUM.
    expect(screen.getAllByText("Заклучено").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Вклучено").length).toBeGreaterThan(0);
    // limit-kind feature: a numeric limit and "unlimited" both render, the
    // capped one marked yellow (p-warn) rather than green — it's reachable
    // but restricted, not a plain "on".
    expect(screen.getByText("150")).toHaveClass("p-warn");
    expect(screen.getAllByText("Неограничено")[0]).toHaveClass("p-ok");

    expect(screen.queryByRole("button", { name: /плати|купи/i })).toBeNull();
  });

  it("marks the active package and offers the venue's number", async () => {
    render(await PackagesPage());

    expect(screen.getByRole("heading", { name: "Вашиот активен пакет: PREMIUM" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "PREMIUM" })).getByText("Активен")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "START" })).queryByText("Активен")).toBeNull();
    expect(screen.getByRole("link", { name: "Контактирај го салонот" })).toHaveAttribute("href", "tel:+38970123456");
    expect(screen.getByRole("button", { name: "Копирај број: +389 70 123 456" })).toBeInTheDocument();
  });

  it("never names an internal plan, and falls back to the e-mail or Поддршка", async () => {
    couplePackage.mockResolvedValue({ ...VENUE, activePackageId: null, venuePhone: null });
    const first = render(await PackagesPage());
    expect(screen.getByRole("heading", { name: "Вашиот пакет е договорен со салонот" })).toBeInTheDocument();
    expect(screen.queryByText("Активен")).toBeNull();
    expect(screen.getByRole("link", { name: "Контактирај го салонот" })).toHaveAttribute("href", "mailto:sala@example.mk");
    first.unmount();

    couplePackage.mockResolvedValue({ ...VENUE, venuePhone: null, venueEmail: null });
    render(await PackagesPage());
    expect(screen.getByRole("link", { name: "Контактирај го салонот" })).toHaveAttribute("href", "/couple/support");
  });

  it("does not list the retired co-organizers feature, in the rows or the count (0226)", async () => {
    const { container } = render(await PackagesPage());

    expect(screen.queryByText("Дополнителни организатори")).toBeNull();
    const listed = FEATURES.filter((f) => f.scope === "event").length - 1;
    // PREMIUM has everything on.
    expect(container.querySelectorAll(".pk-count")[1].textContent).toBe(`Вклучено: ${listed} од ${listed}`);
    expect(container.querySelectorAll(".pk-list")[1].children).toHaveLength(listed);
  });

  it("lists no invitation font and colour feature: every package has it", async () => {
    render(await PackagesPage());

    expect(screen.queryByText("Фонт и бои на поканата")).toBeNull();
  });
});
