import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("@/lib/admin/guard", () => ({ requireAdmin: vi.fn(async () => ({ adminUserId: "a", requestId: null })) }));
// PlansPage renders CreatePlanForm (client component), which calls
// useRouter() for the post-create redirect - needs a mount, same as
// AdminLogin.test.tsx's mock.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/admin/queries", () => ({
  getOverviewStats: vi.fn(async () => ({ venues: 12, activeVenues: 7, blockedVenues: 1, signupsByWeek: Array.from({ length: 4 }, (_, i) => ({ week: `2028-01-0${i + 1}`, count: i })), upcomingEvents: 5, newMessages: 3 })),
  getSignupsByWeek: vi.fn(async () => [{ week: "2028-02-01", count: 2 }]),
  listAudit: vi.fn(async () => ({ rows: [], hasMore: false })),
  listBillingAlerts: vi.fn(async () => ({
    overdue: [{ id: "v2", name: "Сала Доцни", paidUntil: "2028-01-05", restriction: "warning" }],
    soon: [],
  })),
  listOrphanedPayments: vi.fn(async () => [
    { id: "op1", venueName: "Сала Затворена", receivedOn: "2027-12-01", amount: 4500.1, periodFrom: "2027-12-01", periodTo: "2027-12-31", note: null },
  ]),
  listVenues: vi.fn(async () => [
    { id: "v1", name: "Сала Езеро", planId: "p", planName: "Стандарден", createdAt: "2027-12-31T23:30:00Z", staffCount: 2, eventCount: 9, lastSignInAt: "2028-02-02T23:10:00Z", blockedAt: null, restriction: "read_only", paidUntil: null },
  ]),
  listPlans: vi.fn(async () => [
    { id: "p1", name: "Стандарден", description: null, sortOrder: 0, isDefault: true, isPublic: false, venueCount: 3, features: {} },
  ]),
}));

vi.mock("@/lib/admin/storage", () => ({ getVenuesStorageTotals: vi.fn(async () => new Map([["v1", 1.5 * 1024 ** 3]])) }));

import OverviewPage from "@/app/admin/(panel)/page";
import VenuesPage from "@/app/admin/(panel)/venues/page";
import PlansPage from "@/app/admin/(panel)/plans/page";

describe("admin pages", () => {
  it("overview shows the counts", async () => {
    render(await OverviewPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByText("Активни (30 дена)")).toBeInTheDocument();
  });
  it("resetting one date-range popup keeps the other popup's range intact", async () => {
    render(
      await OverviewPage({
        searchParams: Promise.resolve({ signupsFrom: "2028-01-01", signupsTo: "2028-01-31", actionsFrom: "2028-02-01", actionsTo: "2028-02-07" }),
      })
    );
    const resetLinks = screen.getAllByRole("link", { name: "Избери друг период" });
    expect(resetLinks).toHaveLength(2);
    // The signups popup's reset must drop signupsFrom/To but keep actionsFrom/To.
    expect(resetLinks[0]).toHaveAttribute("href", "/admin?actionsFrom=2028-02-01&actionsTo=2028-02-07");
    // And vice versa for the actions popup's reset.
    expect(resetLinks[1]).toHaveAttribute("href", "/admin?signupsFrom=2028-01-01&signupsTo=2028-01-31");
  });

  it("places each popup's arrow right next to its own title, not at the far end of the row", async () => {
    render(await OverviewPage({ searchParams: Promise.resolve({}) }));
    const heading = screen.getByText("Нови локали по недела");
    const group = heading.parentElement!;
    expect(group.querySelector("h2")).toBe(heading);
    expect(group.querySelector("button[aria-label^='Избери период']")).toBeTruthy();
  });

  // Group E decisions 1 and 4: the billing reminders, with the way to the venue's restriction control.
  it("overview lists overdue and soon-expiring venues, linking to each venue's restriction control", async () => {
    render(await OverviewPage({ searchParams: Promise.resolve({}) }));
    const overdue = within(screen.getByRole("region", { name: "Плаќања" })).getByRole("row", { name: /Сала Доцни/ });
    expect(overdue).toHaveTextContent("Задоцнето");
    expect(overdue).toHaveTextContent("05.01.2028");
    expect(overdue).toHaveTextContent("Предупредување");
    expect(screen.getByRole("link", { name: "Сала Доцни" })).toHaveAttribute("href", "/admin/venues/v2");
    expect(screen.getByRole("link", { name: "Ограничи" })).toHaveAttribute("href", "/admin/venues/v2#ogranicuvanje");
    expect(screen.queryByText("Наскоро истекува")).not.toBeInTheDocument();
  });

  it("venues list links to detail and shows billing, the level and the storage", async () => {
    render(await VenuesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("link", { name: "Сала Езеро" })).toHaveAttribute("href", "/admin/venues/v1");
    expect(screen.getByText("Нема уплата")).toBeInTheDocument();
    expect(screen.getByText("Само за читање")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Простор" })).toBeInTheDocument();
    expect(screen.getByText("1,5 GB")).toBeInTheDocument();
    // The Skopje day, in short digits: both were already the next day there.
    expect(screen.getByRole("cell", { name: "01.01.2028" })).toHaveAttribute("data-label", "Регистриран");
    expect(screen.getByRole("cell", { name: "03.02.2028" })).toHaveAttribute("data-label", "Последна најава");
  });

  // 0208: payments of a deleted venue are kept for accounting and still listed.
  it("overview lists payments of deleted venues", async () => {
    render(await OverviewPage({ searchParams: Promise.resolve({}) }));
    const kept = screen.getByRole("region", { name: "Плаќања од избришани локали" });
    expect(kept).toHaveTextContent("Сала Затворена");
    expect(kept).toHaveTextContent("01.12.2027 – 31.12.2027");
    expect(kept).toHaveTextContent("4.500 ден");
  });
  it("plans list links to detail and shows the default badge", async () => {
    render(await PlansPage());
    expect(screen.getByRole("link", { name: "Стандарден" })).toHaveAttribute("href", "/admin/plans/p1");
    expect(screen.getByRole("cell", { name: "Да" })).toBeInTheDocument();
  });
});
