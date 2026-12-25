import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor, fireEvent } from "@testing-library/react";
import { ReportsClient } from "@/components/venue/dashboard/ReportsClient";
import { NotificationsList } from "@/components/venue/dashboard/NotificationsList";
import { ManagerElevationProvider, ManagerElevationContext } from "@/components/venue/shell/ManagerElevationContext";
import type { ReportData } from "@/lib/venue/reports";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));

const report: ReportData = {
  byMonth: [
    { month: "2026-12", events: 1, guests: 200, contracted: 100000, paid: 20000, owed: 80000 },
    { month: "2027-01", events: 2, guests: 500, contracted: 130000, paid: 30000, owed: 110000 },
  ],
  byType: [{ type: "wedding", count: 3 }, { type: "birthday", count: 1 }],
  byStatus: [{ status: "confirmed", count: 3 }, { status: "cancelled", count: 1 }],
  byRoom: [
    { roomId: "big", roomName: "Голема сала", events: 3, seatCapacity: 400, avgFill: 0.7 },
    { roomId: "small", roomName: "Мала сала", events: 0, seatCapacity: 100, avgFill: null },
  ],
  totals: {
    events: 3, guests: 700, guestsEstimated: 30, guestSources: { numbers: 1, confirmed: 1, estimate: 1 }, deleted: 1,
    contracted: 230000, paid: 50000, owed: 190000,
  },
  cancelled: { count: 1, keptDeposits: 10000 },
};
const rooms = [{ id: "big", name: "Голема сала" }, { id: "small", name: "Мала сала" }];

beforeEach(() => {
  mockPush.mockReset();
});

describe("ReportsClient (B9)", () => {
  it("shows the totals, months, types and hall fill", () => {
    render(
      <ManagerElevationProvider>
        <ReportsClient initialReport={report} rooms={rooms} filters={{ from: "2026-12-01", to: "2027-01-31" }} />
      </ManagerElevationProvider>
    );
    const kpis = screen.getByRole("region", { name: "Вкупно" });
    expect(within(kpis).getByText("3")).toBeInTheDocument();
    expect(within(kpis).getByText("без откажани, од кои 1 избришани")).toBeInTheDocument();
    expect(within(kpis).getByText("700")).toBeInTheDocument();
    expect(within(kpis).getByText("конечни бројки, од кои проценка: 30")).toBeInTheDocument();
    expect(within(kpis).getByText(/230\.000 ден/)).toBeInTheDocument();
    expect(within(kpis).getByText("Договорено")).toBeInTheDocument();
    expect(within(kpis).getByText(/50\.000 ден/)).toBeInTheDocument();
    expect(within(kpis).getByText("Останува да се плати")).toBeInTheDocument();
    expect(within(kpis).getByText(/190\.000 ден/)).toBeInTheDocument();
    expect(within(kpis).getByText("задржани капари: 10.000 ден")).toBeInTheDocument();
    expect(screen.getByTestId("guest-sources")).toHaveTextContent(
      "Гости по настани: 1 по испратени бројки за мени, 1 по потврдени гости, 1 по проценка на локалот.",
    );
    expect(screen.getByText(/Настан во повеќе сали се брои во секоја/)).toBeInTheDocument();
    const months = screen.getByRole("table", { name: "По месец" });
    expect(within(months).getAllByRole("row")).toHaveLength(3);
    expect(within(months).getByText("јануари 2027")).toBeInTheDocument();
    expect(screen.getByText("Свадба")).toBeInTheDocument();
    expect(screen.getByText("Откажан")).toBeInTheDocument();
    expect(screen.getByText("70%")).toBeInTheDocument();
    expect(screen.getByLabelText("Од")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("Сала")).toHaveValue("");
  });

  it("sizes each status/type bar by its share of the total, not relative to the biggest category", () => {
    // 2 events, 1 confirmed / 1 in preparation: both bars must read 50%,
    // not both 100% just because they're tied for "most".
    const twoEvents: ReportData = {
      ...report,
      byType: [{ type: "wedding", count: 2 }],
      byStatus: [{ status: "confirmed", count: 1 }, { status: "preparation", count: 1 }],
      totals: { ...report.totals, events: 2 },
    };
    const { container } = render(
      <ManagerElevationProvider>
        <ReportsClient initialReport={twoEvents} rooms={rooms} filters={{ from: "2026-12-01", to: "2027-01-31" }} />
      </ManagerElevationProvider>
    );
    const fills = container.querySelectorAll(".s3-bar-fill");
    // byType has a single row (100% of itself) then byStatus's two 50% rows.
    expect(Array.from(fills).map((el) => (el as HTMLElement).style.width)).toEqual(["100%", "50%", "50%"]);
  });

  it("says so when the period has no events", () => {
    const empty: ReportData = {
      ...report,
      byMonth: [],
      byType: [],
      byStatus: [],
      totals: { events: 0, guests: 0, guestsEstimated: 0, guestSources: { numbers: 0, confirmed: 0, estimate: 0 }, deleted: 0, contracted: 0, paid: 0, owed: 0 },
      cancelled: { count: 0, keptDeposits: 0 },
    };
    render(
      <ManagerElevationProvider>
        <ReportsClient initialReport={empty} rooms={rooms} filters={{ from: "2027-01-01", to: "2027-12-31" }} />
      </ManagerElevationProvider>
    );
    expect(screen.getByText("Нема настани во избраниот период.")).toBeInTheDocument();
  });

  it("shows an owner/manager-only message when not elevated", () => {
    render(
      <ManagerElevationProvider>
        <ReportsClient rooms={[]} filters={{}} />
      </ManagerElevationProvider>
    );
    expect(screen.getByText("Извештаите се достапни само за менаџери.")).toBeInTheDocument();
  });

  it("submits the filter via client-side navigation instead of a full page reload, so an elevated manager's token survives (final review finding: a real form submit remounted the app and dropped it)", () => {
    render(
      <ManagerElevationProvider>
        <ReportsClient initialReport={report} rooms={rooms} filters={{ from: "2026-12-01", to: "2027-01-31" }} />
      </ManagerElevationProvider>
    );
    fireEvent.change(screen.getByLabelText("Од"), { target: { value: "2027-02-01" } });
    fireEvent.change(screen.getByLabelText("Сала"), { target: { value: "small" } });
    fireEvent.click(screen.getByRole("button", { name: "Прикажи" }));
    expect(mockPush).toHaveBeenCalledWith("/venue/reports?from=2027-02-01&to=2027-01-31&room=small");
  });

  it("keeps the already-loaded report and filter form visible when a later refetch fails (final review finding)", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => report });
    const elevatedValue = { managerName: "Марко", isOwner: false, token: "tok", elevate: async () => ({ ok: true as const }), deAuthorize: () => {}, passwordResetNoticeAt: null, dismissPasswordResetNotice: async () => {} };
    const { rerender } = render(
      <ManagerElevationContext.Provider value={elevatedValue}>
        <ReportsClient rooms={rooms} filters={{ from: "2026-12-01", to: "2027-01-31" }} />
      </ManagerElevationContext.Provider>
    );
    await waitFor(() => expect(screen.getByRole("table", { name: "По месец" })).toBeInTheDocument());

    mockFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Серверска грешка." }) });
    rerender(
      <ManagerElevationContext.Provider value={elevatedValue}>
        <ReportsClient rooms={rooms} filters={{ from: "2027-01-01", to: "2027-02-01" }} />
      </ManagerElevationContext.Provider>
    );
    await waitFor(() => expect(screen.getByText("Серверска грешка.")).toBeInTheDocument());
    // The previously loaded report and its filter form stay visible -
    // the error doesn't blank the whole page out.
    expect(screen.getByRole("table", { name: "По месец" })).toBeInTheDocument();
    expect(screen.getByLabelText("Од")).toBeInTheDocument();
  });
});

describe("NotificationsList (B9)", () => {
  it("groups by day, newest first", () => {
    render(
      <NotificationsList
        today="2027-06-12"
        items={[
          { id: "1", at: "2027-06-12T10:00:00Z", kind: "couple_change", color: "yellow", unseen: false, eventId: "e1", title: "Број на гости · Ана & Марко", detail: "100 → 120" },
          { id: "2", at: "2027-06-10T09:00:00Z", kind: "event_created", color: "blue", unseen: false, eventId: "e1", title: "Нов настан: Ана & Марко", detail: "2027-06-12" },
        ]}
      />,
    );
    const days = screen.getAllByRole("heading", { level: 3 });
    expect(days.map((d) => d.textContent)).toEqual(["Денес", "10 јуни 2027"]);
    expect(screen.getByText("100 → 120")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Ана & Марко/ })[0]).toHaveAttribute("href", "/venue/events?event=e1");
  });

  it("has an empty state", () => {
    render(<NotificationsList today="2027-06-12" items={[]} />);
    expect(screen.getByText("Сè уште нема известувања.")).toHaveClass("s4-empty");
  });
});
