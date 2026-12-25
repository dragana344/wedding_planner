import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { DashboardClient } from "@/components/venue/dashboard/DashboardClient";
import { DOT, oneLine } from "@/lib/dot";
import type { EventDetail } from "@/lib/venue/events";

vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

const canvas = vi.hoisted(() => ({ elements: [] as { id: string; color: string }[] }));
vi.mock("@/components/venue/dashboard/FloorPlanCanvas", async (original) => ({
  ...(await original<object>()),
  FloorPlanCanvas: ({ elements }: { elements: { id: string; color: string }[] }) => {
    canvas.elements = elements;
    return null;
  },
}));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const rooms = [
  { id: "r1", venue_id: "v1", name: "Голема сала", width_cm: 3600, height_cm: 2100, seatTotal: 400 },
  { id: "r2", venue_id: "v1", name: "Мала сала", width_cm: 1500, height_cm: 1000, seatTotal: 80 },
];

function ev(id: string, name: string, roomIds: string[], unseenSections: string[] = []): EventDetail {
  return {
    id, couple_names: name, event_date: "2027-06-01", start_time: "19:00", end_time: null, status: "confirmed", event_type: "wedding",
    guest_count_estimate: 100, menus: [], room_ids: roomIds, unseenSections,
  } as unknown as EventDetail;
}

function renderDashboard(unseen: string[] = [], reservations: unknown[] = []) {
  const layout = { fixedElements: [], layoutElements: [], tableTypes: [] };
  render(
    <DashboardClient
      today="2027-06-01"
      rooms={rooms as never}
      roomLayouts={{ r1: layout, r2: layout } as never}
      menuTemplates={[]}
      todayEvents={[ev("e1", "Ана и Марко", ["r1"], unseen), ev("e2", "Роденден Петар", ["r2"])]}
      todayReservations={reservations as never}
      upcomingEvents={[{ ...ev("e3", "Свадба Илиевски", ["r1", "r2"], unseen), end_time: "01:00" }]}
      weekCounts={[]}
      monthEventDays={{}}
      monthLabel="Јуни"
      nextMonthEventDays={{}}
      nextMonthLabel="Јули"
      stats={{ todayCount: 2, todayGuests: 200, peakGuests: 100, inPreparation: 0, completedToday: 0, upcomingCount: 1, totalCapacity: 480 }}
    />,
  );
}

describe("dashboard reservations", () => {
  it("keeps the phone number apart from the hall and the guests, so a narrow row never breaks inside it", () => {
    renderDashboard([], [{ id: "t1", guest_name: "Тодор", phone: "+389 71 111 015", party_size: 2, room_id: "r2", status: "reserved", start_time: "12:00:00", date: "2027-06-01" }]);
    expect(screen.getByText("Мала сала · 2 гости")).toBeInTheDocument();
    expect(screen.getByText("+389 71 111 015")).toHaveClass("plan-tel");
  });
});

describe("dashboard day", () => {
  it("writes the day inside a sentence, and one planned event in the singular", () => {
    renderDashboard();
    expect(screen.getByText("Денес, вторник, 1 јуни 2027")).toBeInTheDocument();
    expect(screen.getByText(/Нема закажани резервации за вторник, 1 јуни 2027\./)).toBeInTheDocument();
    expect(screen.getByText("2 закажани")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "Сала" })).getByRole("button", { name: "Мала сала" }));
    expect(screen.getByText("1 закажан")).toBeInTheDocument();
  });
});

describe("dashboard upcoming events", () => {
  it("keeps the hours whole on a narrow row, with the dot on the line of the date", () => {
    renderDashboard();
    const row = screen.getByText("Свадба Илиевски").closest(".up-row");
    expect(row?.textContent).toContain(`1 јуни${DOT}${oneLine("19:00 – 01:00")}`);
  });
});

describe("dashboard hall filter (B6)", () => {
  it("shows every hall's events until one hall is picked", () => {
    renderDashboard();
    const filter = screen.getByRole("group", { name: "Сала" });
    expect(within(filter).getByRole("button", { name: "Сите сали" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Ана и Марко")).toBeInTheDocument();
    expect(screen.getByText("Роденден Петар")).toBeInTheDocument();

    fireEvent.click(within(filter).getByRole("button", { name: "Мала сала" }));
    expect(screen.queryByText("Ана и Марко")).not.toBeInTheDocument();
    expect(screen.getByText("Роденден Петар")).toBeInTheDocument();
    expect(screen.getByText("Свадба Илиевски")).toBeInTheDocument(); // uses both halls
  });

  it("links the picked hall's details and a new event in it", () => {
    renderDashboard();
    fireEvent.click(within(screen.getByRole("group", { name: "Сала" })).getByRole("button", { name: "Голема сала" }));
    expect(screen.getByRole("link", { name: "Детали за салата" })).toHaveAttribute("href", "/venue/rooms/r1/floor-plan");
    expect(screen.getByRole("link", { name: "Нов настан во оваа сала" })).toHaveAttribute("href", "/venue/events/new?room=r1");
  });
});

describe("dashboard change marks", () => {
  it("shows ! on today and upcoming events with unseen sections", () => {
    renderDashboard(["guest_count"]);
    expect(screen.getAllByLabelText("Има промени од парот")).toHaveLength(2);
  });

  it("shows no ! without unseen sections", () => {
    renderDashboard();
    expect(screen.queryByLabelText("Има промени од парот")).toBeNull();
  });
});

describe("dashboard day plan: past midnight", () => {
  it("lists yesterday's event still running after midnight as 'продолжува од вчера'", () => {
    const layout = { fixedElements: [], layoutElements: [], tableTypes: [] };
    const late = { ...ev("y1", "Ноќна свадба", ["r1"]), event_date: "2027-05-31", start_time: "20:00:00", end_time: "02:30:00" } as EventDetail;
    render(
      <DashboardClient
        today="2027-06-01" rooms={rooms as never} roomLayouts={{ r1: layout, r2: layout } as never} menuTemplates={[]}
        todayEvents={[]} continuedEvents={[late]} todayReservations={[]} upcomingEvents={[]} weekCounts={[]}
        monthEventDays={{}} monthLabel="Јуни" nextMonthEventDays={{}} nextMonthLabel="Јули"
        stats={{ todayCount: 0, todayGuests: 0, peakGuests: 0, inPreparation: 0, completedToday: 0, upcomingCount: 0, totalCapacity: 480 }}
      />,
    );
    expect(screen.getByText("Ноќна свадба")).toBeInTheDocument();
    expect(screen.getByText("до 02:30")).toBeInTheDocument();
    expect(screen.getByText(/Голема сала · продолжува од вчера/)).toBeInTheDocument();
    expect(screen.queryByText("Нема настани денес")).not.toBeInTheDocument();
  });
});

describe("dashboard hall plan (T1.3)", () => {
  const table = { id: "t1", room_id: "r1", element_type: "table", table_type_id: null, x_cm: 0, y_cm: 0, width_cm: 150, length_cm: 150, rotation_deg: 0, label: null, created_at: "2026-01-01T00:00:00Z" };
  const draw = (event: EventDetail) => {
    const layout = { fixedElements: [], layoutElements: [table], tableTypes: [] };
    render(
      <DashboardClient
        today="2027-06-01" rooms={rooms as never} roomLayouts={{ r1: layout, r2: layout } as never} menuTemplates={[]}
        todayEvents={[event]} todayReservations={[]} upcomingEvents={[]} weekCounts={[]}
        monthEventDays={{}} monthLabel="Јуни" nextMonthEventDays={{}} nextMonthLabel="Јули"
        stats={{ todayCount: 1, todayGuests: 0, peakGuests: 0, inPreparation: 0, completedToday: 0, upcomingCount: 0, totalCapacity: 480 }}
      />,
    );
    return canvas.elements.find((e) => e.id === "t1")!.color;
  };

  it("a wedding takes every table of its hall; a mini event or a cancelled wedding doesn't", () => {
    const wedding = { ...ev("w", "Свадба", ["r1"]), seating_mode: "full" } as EventDetail;
    const taken = draw(wedding);
    const mini = draw({ ...wedding, seating_mode: "mini" } as EventDetail);
    const cancelled = draw({ ...wedding, status: "cancelled" } as EventDetail);
    expect(taken).toBe("#DC2626");
    expect(mini).toBe("#16A34A");
    expect(cancelled).toBe("#16A34A");
  });
});
