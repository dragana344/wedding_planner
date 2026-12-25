import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { GuestsClient } from "@/components/couple/GuestsClient";
import { GuestsSummary } from "@/components/couple/guests/GuestsSummary";
import type { Guest, GuestStats } from "@/lib/couple/guests";

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "g1",
    event_id: "e1",
    full_name: "Ана Петровска",
    phone: null,
    party_size: 2,
    rsvp_status: "pending",
    notes: null,
    side: null,
    invite_token: "tok-g1-xxxxxxxxxxxxxxxxxx",
    email: null,
    children_count: 0,
    menu_counts: {},
    allergies: null,
    rsvp_comment: null,
    invitation_sent_at: null,
    invitation_channel: null,
    ...overrides,
  };
}
function makeStats(overrides: Partial<GuestStats> = {}): GuestStats {
  return {
    total: 4,
    confirmed: 1,
    declined: 1,
    pending: 2,
    invited: 0,
    later: 0,
    totalAttending: 2,
    childrenAttending: 0,
    noMeal: 0,
    menuRechoose: 0,
    menus: [],
    notDone: [],
    invitationsSent: 0,
    allergyNotes: [],
    ...overrides,
  };
}

const list = [
  makeGuest({ id: "a", full_name: "Ана Ръчна", rsvp_status: "confirmed", side: "bride", added_manually: true }),
  makeGuest({ id: "b", full_name: "Борис Дигитален", rsvp_status: "declined", side: "groom" }),
  makeGuest({ id: "c", full_name: "Вера Ръчна", side: "groom", added_manually: true }),
  makeGuest({ id: "d", full_name: "Горан Дигитален", side: "bride" }),
];
const seats = { a: [{ table: "Маса 1", seat: 2 }], b: [{ table: "Маса 2", seat: 1 }], d: [{ table: "Маса 1", seat: 5 }] };
const names = () => screen.queryAllByRole("button", { name: /^Детали за / }).map((b) => (b.getAttribute("aria-label") ?? "").replace("Детали за ", "") || b.textContent);

describe("GuestsClient pack D", () => {
  it("marks hand-added guests with a badge in the list and in the details", () => {
    render(<GuestsClient initialGuests={list} initialStats={makeStats()} eventType="birthday" />);
    expect(screen.getAllByText("РАЧНО ДОДАДЕН ГОСТ")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Ана Ръчна" }));
    expect(within(screen.getByRole("dialog", { name: "Ана Ръчна" })).getByText("РАЧНО ДОДАДЕН ГОСТ")).toBeInTheDocument();
  });

  it("filters hand-added / digital guests, combined with the side tabs and a table filter", () => {
    render(<GuestsClient initialGuests={list} initialStats={makeStats()} eventType="wedding" seatsByGuest={seats} />);
    fireEvent.change(screen.getByLabelText("Филтер по начин на додавање"), { target: { value: "manual" } });
    expect(names()).toEqual(["Ана Ръчна", "Вера Ръчна"]);

    fireEvent.click(screen.getByRole("button", { name: /^Младоженец/ }));
    expect(names()).toEqual(["Вера Ръчна"]);
    fireEvent.click(screen.getByRole("button", { name: /^Сите/ }));

    fireEvent.change(screen.getByLabelText("Филтер по начин на додавање"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Филтер по маса"), { target: { value: "table:Маса 1" } });
    expect(names()).toEqual(["Ана Ръчна", "Горан Дигитален"]);
    fireEvent.change(screen.getByLabelText("Филтер по начин на додавање"), { target: { value: "digital" } });
    expect(names()).toEqual(["Горан Дигитален"]);
    fireEvent.change(screen.getByLabelText("Филтер по маса"), { target: { value: "unseated" } });
    expect(names()).toEqual([]);
    fireEvent.change(screen.getByLabelText("Филтер по начин на додавање"), { target: { value: "" } });
    expect(names()).toEqual(["Вера Ръчна"]);
  });

  it("opens the further filters with a button that stands among the filters and counts the chosen ones", () => {
    render(<GuestsClient initialGuests={list} initialStats={makeStats()} eventType="wedding" seatsByGuest={seats} />);
    const button = screen.getByRole("button", { name: "Повеќе филтри" });
    expect(button.parentElement).toBe(screen.getByLabelText("Филтер по покана").parentElement);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText("Филтер по маса")).not.toBeVisible();

    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Филтер по маса")).toBeVisible();

    // Closed again, the button still says that a filter keeps the list short.
    fireEvent.change(screen.getByLabelText("Филтер по маса"), { target: { value: "unseated" } });
    fireEvent.click(button);
    expect(screen.getByLabelText("Филтер по маса")).not.toBeVisible();
    expect(button).toHaveAccessibleName("Повеќе филтри (1)");
    expect(names()).toEqual(["Вера Ръчна"]);

    // Taking the choice back leaves the filters open.
    fireEvent.click(button);
    fireEvent.change(screen.getByLabelText("Филтер по маса"), { target: { value: "" } });
    expect(screen.getByLabelText("Филтер по маса")).toBeVisible();
    expect(button).toHaveAccessibleName("Повеќе филтри");
  });

  it("shows the table and chair in the list and has no table filter without a seating plan", () => {
    const { unmount } = render(<GuestsClient initialGuests={list} initialStats={makeStats()} eventType="birthday" seatsByGuest={seats} />);
    expect(screen.getByText(/Маса 1, столче 2/)).toBeInTheDocument();
    unmount();
    render(<GuestsClient initialGuests={list} initialStats={makeStats()} eventType="birthday" />);
    expect(screen.queryByLabelText("Филтер по маса")).not.toBeInTheDocument();
  });

  it("lets the couple choose the answer when adding a guest (default: not yet confirmed)", async () => {
    const added = makeGuest({ id: "n", full_name: "Нова", rsvp_status: "confirmed", added_manually: true });
    global.fetch = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url === "/api/couple/guests" ? { guests: [...list, added], stats: makeStats() } : added),
    }));
    render(<GuestsClient initialGuests={list} initialStats={makeStats()} eventType="birthday" />);
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин" }));
    const status = screen.getByLabelText("Одговор на гостинот");
    expect(status).toHaveValue("pending");
    expect(within(status).getAllByRole("option").map((o) => o.textContent)).toEqual(["Потврдено присуство", "Нема да присуствува", "Сè уште не е потврдено"]);
    fireEvent.change(status, { target: { value: "confirmed" } });
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Нова" } });
    fireEvent.click(screen.getByRole("button", { name: "Додади гостин" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests", expect.objectContaining({ method: "POST" })));
    const body = JSON.parse((vi.mocked(global.fetch).mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST")![1] as RequestInit).body as string);
    expect(body.rsvp_status).toBe("confirmed");
  });

  it("has an Извоз menu: Excel with the chosen filter, CSV and print", () => {
    render(<GuestsClient initialGuests={list} initialStats={makeStats()} eventType="wedding" seatsByGuest={seats} />);
    expect(screen.getByRole("link", { name: "Извези Excel" })).toHaveAttribute("href", "/api/couple/guests/export/xlsx?filter=all");
    fireEvent.change(screen.getByLabelText("Кои гости да се извезат"), { target: { value: "table:Маса 1" } });
    expect(screen.getByRole("link", { name: "Извези Excel" })).toHaveAttribute("href", `/api/couple/guests/export/xlsx?filter=${encodeURIComponent("table:Маса 1")}`);
    expect(screen.getByRole("link", { name: "Печати листа" })).toHaveAttribute("href", `/couple/guests/print?filter=${encodeURIComponent("table:Маса 1")}`);
    expect(screen.getByRole("link", { name: "Извези CSV" })).toHaveAttribute("href", `/api/couple/guests/export?filter=${encodeURIComponent("table:Маса 1")}`);
  });

  it("a wedding's export choices include both sides", () => {
    render(<GuestsClient initialGuests={list} initialStats={makeStats()} eventType="wedding" />);
    const options = within(screen.getByLabelText("Кои гости да се извезат")).getAllByRole("option").map((o) => o.getAttribute("value"));
    expect(options).toContain("side:bride");
    expect(options).toContain("side:groom");
    expect(options).toContain("manual");
  });
});

describe("GuestsSummary donut", () => {
  it("shows counts and percentages per category, the total and the hand-added guests", () => {
    render(<GuestsSummary stats={makeStats()} manualCount={2} />);
    expect(screen.getByText("Потврдено 1 (25%)")).toBeInTheDocument();
    expect(screen.getByText("Ќе одговорам подоцна / Без одговор 2 (50%)")).toBeInTheDocument();
    expect(screen.getByText("Нема да присуствуваат 1 (25%)")).toBeInTheDocument();
    expect(screen.getByText("Вкупно гости 4")).toBeInTheDocument();
    expect(screen.getByText("Рачно евидентирани гости 2")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Одговори од 4 гости/ })).toBeInTheDocument();
  });

  it("an empty list shows zeros, not NaN", () => {
    render(<GuestsSummary stats={makeStats({ total: 0, confirmed: 0, declined: 0, pending: 0 })} />);
    expect(screen.getByText("Потврдено 0 (0%)")).toBeInTheDocument();
  });
});

describe("answers that still wait (shared link)", () => {
  it("says they are not in the numbers", () => {
    const { rerender } = render(<GuestsSummary stats={makeStats()} pendingAnswers={2} />);
    expect(screen.getByRole("note")).toHaveTextContent("2 одговори чекаат проверка и не се во бројките.");
    rerender(<GuestsSummary stats={makeStats()} pendingAnswers={1} />);
    expect(screen.getByRole("note")).toHaveTextContent("1 одговор чека проверка и не е во бројките.");
    rerender(<GuestsSummary stats={makeStats()} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});
