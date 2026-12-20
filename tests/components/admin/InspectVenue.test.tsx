import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";

// "Погледни како локалот" (app/admin/(panel)/venues/[id]/inspect/page.tsx):
// labelled read-only, no write controls, every view audited with its
// section, and none of the guests' or couples' personal data on screen.
const m = vi.hoisted(() => ({
  requireAdmin: vi.fn(async () => ({ adminUserId: "a", requestId: null })),
  recordInspection: vi.fn(async () => {}),
  getInspectVenue: vi.fn(),
  getInspectOverview: vi.fn(),
  listInspectEvents: vi.fn(),
  listInspectReservationDays: vi.fn(),
  listInspectHalls: vi.fn(),
  listInspectMenus: vi.fn(),
  listInspectManagers: vi.fn(),
  getInspectSettings: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin: m.requireAdmin }));
vi.mock("next/navigation", () => ({ notFound: m.notFound }));
vi.mock("@/lib/admin/inspect", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/inspect")>()),
  recordInspection: m.recordInspection,
  getInspectVenue: m.getInspectVenue,
  getInspectOverview: m.getInspectOverview,
  listInspectEvents: m.listInspectEvents,
  listInspectReservationDays: m.listInspectReservationDays,
  listInspectHalls: m.listInspectHalls,
  listInspectMenus: m.listInspectMenus,
  listInspectManagers: m.listInspectManagers,
  getInspectSettings: m.getInspectSettings,
}));

import InspectVenuePage from "@/app/admin/(panel)/venues/[id]/inspect/page";

const VENUE = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

beforeEach(() => {
  vi.clearAllMocks();
  m.getInspectVenue.mockResolvedValue({
    id: VENUE, name: "Сала Езеро", planName: "Стандарден", createdAt: "2026-01-05T10:00:00Z", blockedAt: null, blockedReason: null,
    deletionScheduledFor: null, restriction: { level: "read_only", reason: "Доцни" },
  });
  m.getInspectOverview.mockResolvedValue({
    events: 12, upcomingEvents: 4, cancelledEvents: 1, halls: 2, archivedHalls: 0, tables: 30, menus: 3, managers: 2, lastSignInAt: null,
    reservationsNext30Days: 9, storageBytes: 0,
  });
  m.listInspectEvents.mockResolvedValue({
    total: 30,
    pageCount: 2,
    events: [
      {
        id: "e1", date: "2099-06-14", startTime: "18:00:00", endTime: "23:30:00", status: "confirmed", type: "wedding", typeLabel: null,
        coupleNames: "Ана и Марко", mini: false, halls: ["Голема сала"], guestEstimate: 150, contractedGuests: 140, finalGuests: 138, finalGuestsSource: "confirmed",
      },
    ],
  });
  m.listInspectReservationDays.mockResolvedValue([{ day: "2099-06-01", reservations: 3, people: 11, cancelled: 1, forEvents: 0 }]);
  m.listInspectHalls.mockResolvedValue([{ id: "r1", name: "Голема сала", archived: false, sizeM: "20 × 15 m", tableTypes: [{ name: "Кружна", seats: 10, quantity: 12 }], placedTables: 8 }]);
  m.listInspectMenus.mockResolvedValue({ dishes: 14, menus: [{ id: "m1", name: "Свадбено мени", archived: false, items: 6, usedByEvents: 3 }] });
  m.listInspectManagers.mockResolvedValue([{ id: "x", name: "Сопственик", isOwner: true, createdAt: "2026-01-05T10:00:00Z", locked: false }]);
  m.getInspectSettings.mockResolvedValue({
    address: "Ул. 1", phone: "02 123", hasLogo: true, brandColor: "#aa8844", coupleSeatingSelfEdit: true, rsvpDeadlineDays: 15,
    termsVersion: "2026-10", termsAcceptedAt: "2026-01-06T10:00:00Z", featureOverrides: 2,
  });
});

async function renderTab(tab?: string, extra: Record<string, string> = {}) {
  return render(await InspectVenuePage({ params: Promise.resolve({ id: VENUE }), searchParams: Promise.resolve({ ...(tab ? { tab } : {}), ...extra }) }));
}

function expectReadOnly(container: HTMLElement) {
  expect(container.querySelectorAll("form, input, select, textarea, button")).toHaveLength(0);
}

describe("inspect venue page", () => {
  it("is labelled read-only, shows the overview and audits the view", async () => {
    const { container } = await renderTab();
    expect(screen.getByText("Преглед само за читање - ништо не може да се промени")).toBeInTheDocument();
    expect(screen.getByText(/Ограничување: Само за читање/)).toBeInTheDocument();
    expect(screen.getByText("Претстојни настани").nextSibling).toHaveTextContent("4");
    expect(m.recordInspection).toHaveBeenCalledWith(VENUE, "overview");
    expect(screen.getByRole("link", { name: "Преглед" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Настани" })).toHaveAttribute("href", `/admin/venues/${VENUE}/inspect?tab=events`);
    expectReadOnly(container);
  });

  it("checks the admin before anything else, and 404s an unknown venue without auditing", async () => {
    m.getInspectVenue.mockResolvedValue(null);
    await expect(renderTab()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(m.requireAdmin).toHaveBeenCalledWith({ page: true });
    expect(m.recordInspection).not.toHaveBeenCalled();
  });

  it("lists events with date, time, halls, status and guest numbers, paged", async () => {
    const { container } = await renderTab("events", { page: "2" });
    expect(m.listInspectEvents).toHaveBeenCalledWith(VENUE, 2);
    expect(m.recordInspection).toHaveBeenCalledWith(VENUE, "events");
    const row = screen.getByText("Ана и Марко").closest("tr")!;
    expect(within(row).getByText("14.06.2099")).toBeInTheDocument();
    expect(within(row).getByText("18:00 – 23:30")).toBeInTheDocument();
    expect(within(row).getByText("Голема сала")).toBeInTheDocument();
    expect(within(row).getByText("Потврден")).toBeInTheDocument();
    expect(within(row).getByText("138")).toBeInTheDocument();
    expect(within(row).getByText("Договорени: 140")).toBeInTheDocument();
    expect(screen.getByText("Страница 2 од 2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "‹ Претходна" })).toHaveAttribute("href", `/admin/venues/${VENUE}/inspect?tab=events&page=1`);
    expectReadOnly(container);
  });

  it("shows reservations as day totals only, from the chosen start date", async () => {
    const { container } = await renderTab("reservations", { from: "2099-06-01" });
    expect(m.listInspectReservationDays).toHaveBeenCalledWith(VENUE, "2099-06-01");
    expect(m.recordInspection).toHaveBeenCalledWith(VENUE, "reservations");
    const cells = within(screen.getByText("01.06.2099").closest("tr")!).getAllByRole("cell").map((c) => c.textContent);
    expect(cells).toEqual(["01.06.2099", "3", "11", "0", "1"]);
    expect(screen.getByText(/имињата и телефоните на гостите не се прикажуваат/)).toBeInTheDocument();
    expectReadOnly(container);
  });

  it("ignores a malformed start date", async () => {
    await renderTab("reservations", { from: "'; drop" });
    expect(m.listInspectReservationDays).toHaveBeenCalledWith(VENUE, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it("shows halls, menus, managers and settings without controls", async () => {
    for (const [tab, text] of [
      ["halls", "Кружна: 12 × 10 места"],
      ["menus", "Свадбено мени"],
      ["managers", "Сопственик"],
      ["settings", "Рок за одговор (дена пред настанот)"],
    ] as const) {
      const { container, unmount } = await renderTab(tab);
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
      expect(m.recordInspection).toHaveBeenLastCalledWith(VENUE, tab);
      expectReadOnly(container);
      unmount();
    }
  });

  it("an unknown tab shows (and audits) the overview", async () => {
    await renderTab("guests");
    expect(m.recordInspection).toHaveBeenCalledWith(VENUE, "overview");
    expect(m.getInspectOverview).toHaveBeenCalled();
  });
});
