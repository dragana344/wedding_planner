import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { todayIn } from "@/lib/date";
import { WeekCalendarClient } from "@/components/venue/dashboard/WeekCalendarClient";
import type { EventDetail } from "@/lib/venue/events";

// The calendar's today is Skopje's (decision 8).
function isoToday(): string {
  return todayIn();
}

function baseEvent(overrides: Partial<EventDetail>): EventDetail {
  return {
    id: "e1",
    couple_names: "Ана и Петар",
    event_date: isoToday(),
    start_time: null,
    end_time: null,
    status: "confirmed",
    event_type: "wedding",
    guest_count_estimate: null,
    seating_self_edit_enabled: null, seating_mode: "full",
    created_at: "2026-01-01T10:00:00Z",
    menus: [],
    room_ids: [],
    hasShowcasePhotos: false,
    seatedCount: 0,
    contact_email: null,
    contact_email_2: null,
    contact_phone: null,
    total_price: null,
    deposit_paid: null,
    unseenSections: [],
    menuNumbers: { latest: null, previous: null },
    ...overrides,
  };
}

describe("WeekCalendarClient - overnight events", () => {
  it("shows hour labels wrapping past midnight (grid runs 07:00 to 03:00 the next day)", () => {
    render(<WeekCalendarClient rooms={[]} events={[]} totalCapacity={0} />);
    expect(screen.getByText("07:00")).toBeInTheDocument();
    expect(screen.getByText("23:00")).toBeInTheDocument();
    // Hours after midnight wrap to 00/01/02, not 24/25/26.
    expect(screen.getByText("00:00")).toBeInTheDocument();
    expect(screen.getByText("02:00")).toBeInTheDocument();
  });

  it("an event starting at 19:00 and ending at 02:00 elongates to its full duration, staying in the day it started on", () => {
    const { container } = render(
      <WeekCalendarClient rooms={[]} events={[baseEvent({ start_time: "19:00:00", end_time: "02:00:00" })]} totalCapacity={0} />
    );
    const block = container.querySelector(".cal-event") as HTMLElement;
    expect(block).toBeTruthy();
    // 19:00 → 1140min, 02:00 wraps to 1560min (26:00) on the grid's scale:
    // top = (1140 - 7*60)/60 * 44 = 528px, height = (1560-1140)/60 * 44 = 308px
    // - the full 7-hour span, not clamped to a sliver by a negative diff.
    expect(block.style.top).toBe("528px");
    expect(block.style.height).toBe("308px");
  });

  it("a normal same-day event (10:00-12:00) is unaffected by the midnight-wrap logic", () => {
    const { container } = render(
      <WeekCalendarClient rooms={[]} events={[baseEvent({ start_time: "10:00:00", end_time: "12:00:00" })]} totalCapacity={0} />
    );
    const block = container.querySelector(".cal-event") as HTMLElement;
    // top = (600 - 420)/60*44 = 132px, height = (720-600)/60*44 = 88px
    expect(block.style.top).toBe("132px");
    expect(block.style.height).toBe("88px");
  });
});

describe("WeekCalendarClient - the shown date", () => {
  it("keeps the weekday of a day apart from the date, so that a narrow bar can leave it to the column's head", () => {
    const { container } = render(<WeekCalendarClient rooms={[]} events={[]} totalCapacity={0} />);
    expect(container.querySelector(".dnav-wd")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ден" }));
    const label = container.querySelector(".dnav-l")!;
    expect(label.querySelector(".dnav-wd")!.textContent).toMatch(/^(Понеделник|Вторник|Среда|Четврток|Петок|Сабота|Недела), $/);
    expect(label.textContent).toMatch(/^\S+, \d{1,2} \S+ \d{4}$/);
  });
});

describe("WeekCalendarClient - two events on one day", () => {
  const two = [
    baseEvent({ id: "a", couple_names: "Ана и Петар", start_time: "18:00:00", end_time: "23:00:00" }),
    baseEvent({ id: "b", couple_names: "Роденден Мила", event_type: "birthday", start_time: "19:00:00", end_time: "22:00:00" }),
  ];

  it("puts overlapping events side by side as two thinner columns", () => {
    const { container } = render(<WeekCalendarClient rooms={[]} events={two} totalCapacity={0} />);
    const blocks = [...container.querySelectorAll(".cal-event")] as HTMLElement[];
    expect(blocks).toHaveLength(2);
    expect(blocks.map((b) => b.style.left)).toEqual(["calc(0% + 3px)", "calc(50% + 3px)"]);
    expect(blocks.every((b) => b.style.width === "calc(50% - 6px)")).toBe(true);
  });

  it("marks the day with an event count in the header and dots in the small calendar", () => {
    render(<WeekCalendarClient rooms={[]} events={two} totalCapacity={0} />);
    expect(screen.getByText("2 настани", { selector: ".cal-multi" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "2 настани" })).toBeInTheDocument();
  });

  it("keeps a lone event full width", () => {
    const { container } = render(<WeekCalendarClient rooms={[]} events={[two[0]]} totalCapacity={0} />);
    const block = container.querySelector(".cal-event") as HTMLElement;
    expect(block.style.width).toBe("calc(100% - 6px)");
    expect(container.querySelector(".cal-multi")).toBeNull();
  });
});

describe("WeekCalendarClient - room colors", () => {
  const rooms = [
    { id: "r1", name: "Голема сала", seatTotal: 200 },
    { id: "r2", name: "Тераса", seatTotal: 60 },
  ] as never;

  it("colors each event by its room and names every room's color in a legend", () => {
    const { container } = render(
      <WeekCalendarClient
        rooms={rooms}
        events={[
          baseEvent({ id: "a", room_ids: ["r1"], start_time: "18:00:00", end_time: "23:00:00" }),
          baseEvent({ id: "b", room_ids: ["r2"], start_time: "19:00:00", end_time: "22:00:00" }),
          baseEvent({ id: "c", room_ids: [], start_time: "10:00:00", end_time: "12:00:00" }),
        ]}
        totalCapacity={0}
      />,
    );
    const legend = screen.getByLabelText("Боја по сала");
    expect(legend).toHaveTextContent("Голема сала");
    expect(legend).toHaveTextContent("Тераса");
    expect(legend).toHaveTextContent("Без сала");
    const colorOf = (id: string) =>
      ([...container.querySelectorAll(".cal-event")] as HTMLElement[]).find((el) => el.getAttribute("href")?.endsWith(id))!.style.borderLeftColor;
    expect(colorOf("=a")).toBe("rgb(201, 153, 47)");
    expect(colorOf("=b")).toBe("rgb(37, 99, 235)");
    expect(colorOf("=c")).toBe("rgb(139, 143, 153)");
  });
});

describe("WeekCalendarClient on a phone", () => {
  const desktopMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({ ...desktopMatchMedia(query), matches: true })) as typeof window.matchMedia;
    return () => {
      window.matchMedia = desktopMatchMedia;
    };
  });

  it("lists the day's events instead of an hour grid, with an empty state", () => {
    const { unmount } = render(<WeekCalendarClient rooms={[]} events={[]} totalCapacity={0} />);
    expect(screen.getByText("Нема настани овој ден.")).toBeInTheDocument();
    expect(screen.queryByText("07:00")).not.toBeInTheDocument();
    unmount();

    render(<WeekCalendarClient rooms={[]} events={[baseEvent({ start_time: "18:00:00", end_time: "23:00:00" })]} totalCapacity={0} />);
    const row = screen.getByRole("link", { name: /Ана и Петар/ });
    expect(row).toHaveTextContent("18:00");
    expect(row).toHaveTextContent("Потврден");
  });

  it("folds the filters behind 'Филтри' and counts the active ones", () => {
    render(<WeekCalendarClient rooms={[]} events={[]} totalCapacity={0} />);
    const toggle = screen.getByRole("button", { name: "Филтри" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    fireEvent.change(screen.getByDisplayValue("Сите статуси"), { target: { value: "confirmed" } });
    expect(screen.getByRole("button", { name: "Филтри (1)" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("link", { name: /Нов настан/ })).toHaveLength(1);
  });
});

describe("WeekCalendarClient - today is Skopje's (decision 8)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks Skopje's date as today, and moves on at Skopje midnight", () => {
    vi.useFakeTimers();
    // 23:30 UTC on the 19th is already 00:30 on the 20th in Skopje.
    vi.setSystemTime(new Date("2026-11-19T23:30:00Z"));
    const { container } = render(<WeekCalendarClient rooms={[]} events={[]} totalCapacity={0} />);
    expect(container.querySelector(".mc-d.is-today")?.textContent).toBe("20");

    // The next Skopje midnight (23:00 UTC on the 20th) and a second later.
    act(() => {
      vi.advanceTimersByTime(23.5 * 3600_000 + 2000);
    });
    expect(container.querySelector(".mc-d.is-today")?.textContent).toBe("21");
  });
});

describe("WeekCalendarClient - events past midnight on the next day (group C)", () => {
  // Monday of the week on screen, so the next day is in the same week.
  function mondayIso(): string {
    const [y, m, d] = isoToday().split("-").map(Number);
    const date = new Date(y, m - 1, d);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  it("draws an event before 07:00 in the morning hours of its own day (T1.3)", () => {
    const { container } = render(
      <WeekCalendarClient rooms={[]} events={[baseEvent({ event_date: mondayIso(), start_time: "05:30:00", end_time: "09:00:00" })]} totalCapacity={0} />
    );
    expect(screen.getByText("05:00")).toBeInTheDocument();
    const block = container.querySelector(".cal-event") as HTMLElement;
    // The grid now starts at 05:00: half an hour down, three and a half long.
    expect(block.style.top).toBe("22px");
    expect(block.style.height).toBe("154px");
    expect(container.querySelectorAll(".cal-cont")).toHaveLength(0);
  });

  it("names both years in the week over New Year (T1.3)", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-30T12:00:00+01:00") });
    render(<WeekCalendarClient rooms={[]} events={[]} totalCapacity={0} />);
    // In a narrow header the line may break after the dash only, never inside a date.
    expect(screen.getByText("28 декември 2026 - 3 јануари 2027").textContent).toBe("28\u00a0декември\u00a02026\u00a0- 3\u00a0јануари\u00a02027");
    vi.useRealTimers();
  });

  it("notes a 22:00–03:00 event on the next day's column as continuing", () => {
    const { container } = render(
      <WeekCalendarClient rooms={[]} events={[baseEvent({ event_date: mondayIso(), start_time: "22:00:00", end_time: "03:00:00" })]} totalCapacity={0} />
    );
    const notes = container.querySelectorAll(".cal-cont");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toContain("Ана и Петар · продолжува до 03:00");
    // The day column cuts the note short; pointing at it shows all of it.
    expect(notes[0]).toHaveAttribute("title", expect.stringMatching(/^Ана и Петар · .+ · продолжува до 03:00$/));
    // Still one block, in the column it started in.
    expect(container.querySelectorAll(".cal-event")).toHaveLength(1);
  });

  it("an event ending at midnight or the same evening doesn't continue", () => {
    const { container } = render(
      <WeekCalendarClient
        rooms={[]}
        events={[
          baseEvent({ id: "a", event_date: mondayIso(), start_time: "18:00:00", end_time: "00:00:00" }),
          baseEvent({ id: "b", event_date: mondayIso(), start_time: "10:00:00", end_time: "12:00:00" }),
        ]}
        totalCapacity={0}
      />
    );
    expect(container.querySelectorAll(".cal-cont")).toHaveLength(0);
  });
});
