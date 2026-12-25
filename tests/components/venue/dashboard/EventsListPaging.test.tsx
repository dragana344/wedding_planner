import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ManagerElevationContext, ManagerElevationProvider } from "@/components/venue/shell/ManagerElevationContext";
import * as listsClient from "@/lib/venue/event-lists-client";
import * as eventsClient from "@/lib/venue/events-client";
import { DOT, oneLine } from "@/lib/dot";
import { EventsClient } from "@/components/venue/dashboard/EventsClient";
import type { EventDetail } from "@/lib/venue/events";

// Decision 1 + 7: Настани loads by view and page, and its search box asks the
// database over every date.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/venue/showcase", async (orig) => ({ ...(await orig<object>()), listShowcasePhotos: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/venue/credentials", async (orig) => ({ ...(await orig<object>()), getEventUsername: vi.fn().mockResolvedValue("ana-marko") }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

function ev(id: string, overrides: Partial<EventDetail> = {}): EventDetail {
  return {
    id, couple_names: `Пар ${id}`, event_date: "2099-06-12", start_time: "18:00:00", end_time: "23:00:00", status: "confirmed",
    event_type: "wedding", guest_count_estimate: 100, seating_self_edit_enabled: null, seating_mode: "full", created_at: "2026-01-01T10:00:00Z",
    menus: [], room_ids: [], hasShowcasePhotos: false, seatedCount: 0, contact_email: null, contact_email_2: null, contact_phone: null,
    total_price: null, deposit_paid: null, unseenSections: [], menuNumbers: { latest: null, previous: null }, ...overrides,
  };
}

const counts = {
  total: 1101, upcoming_list: 51, today_list: 0, week_list: 0, month_list: 0, past_list: 1050, after_today: 51,
  upcoming_active: 51, today_active: 0, month_active: 0, guests_active: 5100,
};

beforeEach(() => {
  vi.restoreAllMocks();
});

function renderList(props: Partial<React.ComponentProps<typeof EventsClient>> = {}) {
  const firstPage = Array.from({ length: 50 }, (_, i) => ev(`u${i}`));
  return render(
    <ManagerElevationProvider>
      <EventsClient venueId="v1" initialEvents={firstPage} initialHasMore initialCounts={counts} rooms={[{ id: "r1", venue_id: "v1", name: "Сала Кристал" } as never]} menuTemplates={[]} initialFilter="upcoming" {...props} />
    </ManagerElevationProvider>,
  );
}

describe("Настани in a narrow column", () => {
  it("keeps the hours whole, and the dot on the line of the day", () => {
    renderList({ initialEvents: [ev("one")] });
    const row = screen.getByRole("button", { name: "Отвори Пар one" }).closest(".row");
    expect(row?.textContent).toContain(`Петок${DOT}${oneLine("18:00 – 23:00")}`);
    expect(row).toHaveTextContent("12 јуни 2099");
  });
});

describe("Настани paging", () => {
  it("'Прикажи повеќе' loads the next page from where the list ends, without doubles", async () => {
    const pageSpy = vi.spyOn(listsClient, "fetchEventsPage").mockResolvedValue({ events: [ev("u49"), ev("u50")], hasMore: false });
    renderList();
    expect(screen.getByText("Прикажани 50 од 51 настани")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Прикажи повеќе/ }));
    await waitFor(() => expect(screen.getByText("Прикажани 51 од 51 настани")).toBeInTheDocument());
    expect(pageSpy).toHaveBeenCalledWith("upcoming", 50);
    expect(screen.getAllByRole("button", { name: "Отвори Пар u49" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Прикажи повеќе/ })).not.toBeInTheDocument();
  });

  it("Поминати asks the server for the past, starting over", async () => {
    const pageSpy = vi.spyOn(listsClient, "fetchEventsPage").mockResolvedValue({ events: [ev("p1", { couple_names: "Минат пар", event_date: "2020-01-01" })], hasMore: true });
    renderList();
    fireEvent.click(screen.getByRole("button", { name: /Поминати/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Отвори Минат пар" })).toBeInTheDocument());
    expect(pageSpy).toHaveBeenCalledWith("past", 0);
    expect(screen.queryByRole("button", { name: "Отвори Пар u0" })).not.toBeInTheDocument();
    expect(screen.getByText("Прикажани 1 од 1050 настани")).toBeInTheDocument();
  });

  it("an event from a link outside the loaded pages still opens", () => {
    const old = ev("old", { couple_names: "Стар пар", event_date: "2019-05-05" });
    renderList({ initialOpenEvent: old, initialEventId: "old" });
    expect(document.querySelector(".modal-panel")).not.toBeNull();
  });
});

describe("Настани search", () => {
  it("searches the database (all dates) and opens the picked event", async () => {
    const hit = { id: "far", couple_names: "Ана & Марко", event_date: "2019-05-05", start_time: "19:00:00", end_time: null, status: "completed" as const, event_type: "wedding" as const, event_type_label: null, room_ids: ["r1"], unseenSections: [] };
    const searchSpy = vi.spyOn(listsClient, "searchEventsViaApi").mockResolvedValue({ hits: [hit], limited: false });
    const byIdSpy = vi.spyOn(listsClient, "fetchEventById").mockResolvedValue(ev("far", { couple_names: "Ана & Марко", event_date: "2019-05-05" }));
    renderList();
    fireEvent.change(screen.getByRole("searchbox", { name: "Пребарај настан" }), { target: { value: "ana" } });
    const row = await screen.findByRole("button", { name: "Отвори Ана & Марко" }, { timeout: 2000 });
    expect(searchSpy).toHaveBeenCalledWith("ana", null, expect.any(AbortSignal));
    expect(row).toHaveTextContent("05.05.2019");
    expect(row).toHaveTextContent("Сала Кристал");
    fireEvent.click(row);
    await waitFor(() => expect(document.querySelector(".modal-panel")).not.toBeNull());
    expect(byIdSpy).toHaveBeenCalledWith("far");
  });

  it("with a manager login the token goes along (phone search); without, a phone-only hint", async () => {
    const searchSpy = vi.spyOn(listsClient, "searchEventsViaApi").mockResolvedValue({ hits: [], limited: false, phoneSkipped: true });
    renderList();
    fireEvent.change(screen.getByRole("searchbox", { name: "Пребарај настан" }), { target: { value: "070 123" } });
    expect(await screen.findByText("Телефонот на парот се пребарува само со најава како менаџер.", undefined, { timeout: 2000 })).toBeInTheDocument();
    expect(searchSpy).toHaveBeenCalledWith("070 123", null, expect.any(AbortSignal));

    searchSpy.mockClear();
    const manager = { managerName: "Марко", isOwner: false, token: "tok", elevate: async () => ({ ok: true as const }), deAuthorize: () => {}, passwordResetNoticeAt: null, dismissPasswordResetNotice: async () => {} };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ events: [] }) }));
    render(
      <ManagerElevationContext.Provider value={manager}>
        <EventsClient venueId="v1" initialEvents={[]} initialCounts={counts} rooms={[]} menuTemplates={[]} initialFilter="upcoming" />
      </ManagerElevationContext.Provider>,
    );
    fireEvent.change(screen.getAllByRole("searchbox", { name: "Пребарај настан" })[1], { target: { value: "070 123" } });
    await waitFor(() => expect(searchSpy).toHaveBeenCalledWith("070 123", "tok", expect.any(AbortSignal)), { timeout: 2000 });
    vi.unstubAllGlobals();
  });

  it("a date fixed from the search results shows there at once (T1.3)", async () => {
    const hit = { id: "far", couple_names: "Ана & Марко", event_date: "2019-05-05", start_time: "19:00:00", end_time: null, status: "preparation" as const, event_type: "wedding" as const, event_type_label: null, room_ids: ["r1"], unseenSections: [] };
    const full = (event_date: string) => ev("far", { ...hit, event_date, created_at: new Date().toISOString() });
    vi.spyOn(listsClient, "searchEventsViaApi").mockResolvedValue({ hits: [hit], limited: false });
    const byId = vi.spyOn(listsClient, "fetchEventById").mockResolvedValue(full("2019-05-05"));
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue(undefined as never);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ events: [], organizers: [] }) }));
    const manager = { managerName: "Марко", isOwner: false, token: "tok", elevate: async () => ({ ok: true as const }), deAuthorize: () => {}, passwordResetNoticeAt: null, dismissPasswordResetNotice: async () => {} };
    render(
      <ManagerElevationContext.Provider value={manager}>
        <EventsClient venueId="v1" initialEvents={[]} initialCounts={counts} rooms={[]} menuTemplates={[]} initialFilter="upcoming" />
      </ManagerElevationContext.Provider>,
    );
    fireEvent.change(screen.getByRole("searchbox", { name: "Пребарај настан" }), { target: { value: "ana" } });
    fireEvent.click(await screen.findByRole("button", { name: "Отвори Ана & Марко" }, { timeout: 2000 }));
    const form = await screen.findByRole("form", { name: "Поправка на датумот" });
    byId.mockResolvedValue(full("2099-05-05"));
    fireEvent.change(form.querySelector("input")!, { target: { value: "2099-05-05" } });
    fireEvent.submit(form);
    await waitFor(() => expect(screen.getByRole("button", { name: "Отвори Ана & Марко" })).toHaveTextContent("05.05.2099"));
    expect(update).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("says when only the first 50 are shown", async () => {
    vi.spyOn(listsClient, "searchEventsViaApi").mockResolvedValue({ hits: [], limited: true });
    renderList();
    fireEvent.change(screen.getByRole("searchbox", { name: "Пребарај настан" }), { target: { value: "пар" } });
    expect(await screen.findByText(/Прикажани се првите 50/, undefined, { timeout: 2000 })).toBeInTheDocument();
  });
});

describe("Настани Денес: past midnight", () => {
  it("also lists yesterday's event that runs past midnight, marked 'продолжува од вчера'", async () => {
    const { todayIn, addDaysToIso } = await import("@/lib/date");
    const yesterday = addDaysToIso(todayIn(), -1);
    const rangeSpy = vi.spyOn(listsClient, "fetchEventsInRange").mockResolvedValue([
      ev("late", { couple_names: "Ноќен пар", event_date: yesterday, start_time: "20:00:00", end_time: "03:00:00" }),
      ev("early", { couple_names: "Дневен пар", event_date: yesterday, start_time: "12:00:00", end_time: "17:00:00" }),
      ev("gone", { couple_names: "Откажан пар", event_date: yesterday, start_time: "21:00:00", end_time: "02:00:00", status: "cancelled" }),
    ]);
    render(
      <ManagerElevationProvider>
        <EventsClient venueId="v1" initialEvents={[ev("t1", { event_date: todayIn() })]} initialHasMore={false} initialCounts={counts} rooms={[]} menuTemplates={[]} initialFilter="today" />
      </ManagerElevationProvider>,
    );
    expect(await screen.findByRole("button", { name: "Отвори Ноќен пар" })).toBeInTheDocument();
    expect(rangeSpy).toHaveBeenCalledWith(yesterday, yesterday, expect.any(AbortSignal));
    expect(screen.getByText("продолжува од вчера · до 03:00")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Отвори Дневен пар" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Отвори Откажан пар" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Отвори Пар t1" })).toBeInTheDocument();
  });
});
