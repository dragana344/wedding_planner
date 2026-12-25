import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { GuestsClient } from "@/components/couple/GuestsClient";
import type { Guest, GuestStats } from "@/lib/couple/guests";

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "g1",
    event_id: "e1",
    full_name: "Ана Петровска",
    phone: "070111222",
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
    total: 1,
    confirmed: 0,
    declined: 0,
    pending: 1,
    invited: 0,
    later: 0,
    totalAttending: 0,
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

const guests = [makeGuest()];
const stats = makeStats();

describe("GuestsClient", () => {
  it("renders stats and the guest list, and adds a guest (non-wedding: flat list, no side field)", async () => {
    const added = makeGuest({ id: "g2", full_name: "Марко С.", party_size: 1 });
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => added })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ guests: [...guests, added], stats: makeStats({ total: 2, pending: 2 }) }) });
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);

    expect(screen.getByText("Ана Петровска")).toBeInTheDocument();
    expect(screen.getByText("покани на листата")).toBeInTheDocument(); // guests summary headline
    expect(screen.queryByText("Страна на невестата")).not.toBeInTheDocument();

    // The add form is folded while the list has guests.
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин", expanded: false }));
    expect(screen.queryByLabelText("Страна")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Марко С." } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "marko@example.mk" } });
    fireEvent.click(screen.getByRole("button", { name: /додади гостин/i }));

    await waitFor(() => expect(screen.getByText("Марко С.")).toBeInTheDocument());
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(init.body)).toMatchObject({ full_name: "Марко С.", email: "marko@example.mk", side: null });
  });

  it("fills every row of the add form, with or without the side and the attendance", () => {
    const cases = [
      { eventType: "wedding", personalLinks: true, lone: false, rest: "2" },
      { eventType: "wedding", personalLinks: false, lone: true, rest: "3" },
      { eventType: "birthday", personalLinks: true, lone: true, rest: "3" },
      { eventType: "birthday", personalLinks: false, lone: false, rest: "4" },
    ];
    for (const { eventType, personalLinks, lone, rest } of cases) {
      const { unmount } = render(<GuestsClient initialGuests={[]} initialStats={makeStats({ total: 0, pending: 0 })} eventType={eventType} personalLinks={personalLinks} />);
      const answer = screen.getByLabelText("Одговор на гостинот").closest("label")!;
      // Two in a row: the last one takes both places when its row has no other field.
      expect(answer.classList.contains("cg-lone")).toBe(lone);
      // Four in a row: the notes take what the row has left.
      expect(screen.getByLabelText("Белешки (по желба)").style.getPropertyValue("--cg-rest")).toBe(rest);
      // cg-name is a guest's name in the list: a field with it has no box.
      expect(screen.getByLabelText("Име и презиме")).not.toHaveClass("cg-name");
      unmount();
    }
  });

  it("opens the add form straight away while the list is empty", () => {
    render(<GuestsClient initialGuests={[]} initialStats={makeStats({ total: 0, pending: 0 })} eventType="birthday" />);
    expect(screen.getByRole("button", { name: "Нов гостин", expanded: true })).toBeInTheDocument();
    expect(screen.getByLabelText("Име и презиме")).toBeInTheDocument();
  });

  it("keeps a guest's details and actions in an accordion, one open at a time", () => {
    const { container } = render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);
    const row = screen.getByText("Ана Петровска", { selector: ".cg-sum b" }).closest("details")!;
    expect(row).not.toHaveAttribute("open");
    // The shared name makes the browser close the last guest when another opens.
    expect([...container.querySelectorAll("details.cg-item")].every((d) => d.getAttribute("name") === "cg-guest")).toBe(true);
    expect(within(row).getByRole("button", { name: "Избриши Ана Петровска" })).toBeInTheDocument();
  });

  it("changes a guest's RSVP status", async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...guests[0], rsvp_status: "confirmed" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ guests: [{ ...guests[0], rsvp_status: "confirmed" }], stats: makeStats({ confirmed: 1, pending: 0 }) }) });
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);

    fireEvent.change(screen.getByLabelText(/статус за ана петровска/i), { target: { value: "confirmed" } });

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests/g1", expect.objectContaining({ method: "PATCH" })));
  });

  it("splits guests into Bride's side / Groom's side columns for a wedding event, and lets a guest be moved", async () => {
    const weddingGuests = [makeGuest({ side: "bride" }), makeGuest({ id: "g2", full_name: "Марко С.", side: "groom" })];
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...weddingGuests[0], side: "groom" }) });
    render(<GuestsClient initialGuests={weddingGuests} initialStats={stats} eventType="wedding" />);

    expect(screen.getByRole("heading", { name: /Страна на невестата/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Страна на младоженецот/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин" }));
    expect(screen.getByLabelText("Страна")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Страна за Ана Петровска"), { target: { value: "groom" } });

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/guests/g1",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ type: "side", side: "groom" }) }),
      ),
    );
  });
});

describe("GuestsClient bride/groom switch (phone remodel)", () => {
  const weddingGuests = [
    makeGuest({ side: "bride" }),
    makeGuest({ id: "g2", full_name: "Марко С.", side: "groom" }),
    makeGuest({ id: "g3", full_name: "Јана Н.", side: "groom" }),
  ];

  it("shows one side at a time from the Сите / Невеста / Младоженец switch, with counts", () => {
    render(<GuestsClient initialGuests={weddingGuests} initialStats={stats} eventType="wedding" />);
    const sw = screen.getByRole("group", { name: "Прикажи страна" });
    expect(within(sw).getByRole("button", { name: "Сите 3" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(within(sw).getByRole("button", { name: "Младоженец 2" }));
    expect(screen.queryByRole("heading", { name: /Страна на невестата/ })).not.toBeInTheDocument();
    expect(screen.getByText("Марко С.")).toBeInTheDocument();
    expect(screen.queryByText("Ана Петровска")).not.toBeInTheDocument();

    fireEvent.click(within(sw).getByRole("button", { name: "Невеста 1" }));
    expect(screen.getByText("Ана Петровска")).toBeInTheDocument();
    expect(screen.queryByText("Марко С.")).not.toBeInTheDocument();
  });

  it("folds a side's list from its heading", () => {
    render(<GuestsClient initialGuests={weddingGuests} initialStats={stats} eventType="wedding" />);
    const brideToggle = screen.getByRole("button", { name: /Страна на невестата/ });
    expect(brideToggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(brideToggle);
    expect(brideToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Ана Петровска")).not.toBeInTheDocument();
    expect(screen.getByText("Марко С.")).toBeInTheDocument();
  });

  it("has no switch for a non-wedding event", () => {
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);
    expect(screen.queryByRole("group", { name: "Прикажи страна" })).not.toBeInTheDocument();
  });
});

describe("GuestsClient shared side and groups", () => {
  const list = [
    makeGuest({ id: "g1", full_name: "Ана Петровска", side: "bride" }),
    makeGuest({ id: "g2", full_name: "Марко С.", side: "shared", group_name: "Семејство Петровски", attendance: "restaurant_only" }),
    makeGuest({ id: "g3", full_name: "Јана Н.", side: "shared", group_name: "Семејство Петровски", attendance: "restaurant_only" }),
    makeGuest({ id: "g4", full_name: "Петар Д.", side: "groom", group_name: "Колеги", attendance: "all_day" }),
    makeGuest({ id: "g5", full_name: "Без Страна", side: null }),
  ];

  function names() {
    return screen.queryAllByRole("button", { name: /^Детали за / }).map((b) => (b.getAttribute("aria-label") ?? "").replace("Детали за ", "") || b.textContent);
  }

  it("has a Заедничка tab with a count, and no guest vanishes from Сите", () => {
    render(<GuestsClient initialGuests={list} initialStats={stats} eventType="wedding" />);
    const sw = screen.getByRole("group", { name: "Прикажи страна" });
    expect(within(sw).getByRole("button", { name: "Сите 5" })).toHaveAttribute("aria-pressed", "true");
    expect(names()).toHaveLength(5);
    expect(screen.getByRole("heading", { name: /Заедничка страна/ })).toBeInTheDocument();
    fireEvent.click(within(sw).getByRole("button", { name: "Заедничка 2" }));
    expect(names()).toEqual(["Марко С.", "Јана Н."]);
  });

  it("moves a guest to the shared side from the row's side select", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...list[0], side: "shared" }) });
    render(<GuestsClient initialGuests={list} initialStats={stats} eventType="wedding" />);
    fireEvent.change(screen.getByLabelText("Страна за Ана Петровска"), { target: { value: "shared" } });
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/guests/g1",
        expect.objectContaining({ body: JSON.stringify({ type: "side", side: "shared" }) }),
      ),
    );
  });

  it("shows group chips and filters by group, combined with the side tabs", () => {
    render(<GuestsClient initialGuests={list} initialStats={stats} eventType="wedding" />);
    expect(screen.getAllByText("Семејство Петровски").length).toBeGreaterThan(0);
    const select = screen.getByLabelText("Филтер по група");
    fireEvent.change(select, { target: { value: "Семејство Петровски" } });
    expect(names()).toEqual(["Марко С.", "Јана Н."]);
    fireEvent.change(select, { target: { value: " none" } });
    expect(names()).toEqual(["Ана Петровска", "Без Страна"]);
    fireEvent.change(select, { target: { value: "" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Прикажи страна" })).getByRole("button", { name: "Младоженец 1" }));
    expect(names()).toEqual(["Петар Д."]);
  });

  it("drops the group's attendance suggestion once the name no longer matches, and never overrides a choice by hand", () => {
    render(<GuestsClient initialGuests={list} initialStats={stats} eventType="wedding" />);
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин", expanded: false }));
    const group = screen.getByLabelText("Група / семејство (по желба)");
    const attendance = screen.getByLabelText("Присуство на гостинот");
    fireEvent.change(group, { target: { value: "Семејство Петровски" } });
    expect(attendance).toHaveValue("restaurant_only");
    fireEvent.change(group, { target: { value: "Семејство Петровски од Битола" } });
    expect(attendance).toHaveValue("all_day");
    fireEvent.change(attendance, { target: { value: "all_day" } });
    fireEvent.change(group, { target: { value: "Семејство Петровски" } });
    expect(attendance).toHaveValue("all_day");
  });

  it("offers groups for an event that is not a wedding, without sides", () => {
    render(<GuestsClient initialGuests={[makeGuest({ group_name: "Колеги" })]} initialStats={stats} eventType="birthday" />);
    expect(screen.getByLabelText("Филтер по група")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин", expanded: false }));
    expect(screen.getByLabelText("Група / семејство (по желба)")).toBeInTheDocument();
    expect(screen.queryByLabelText("Страна")).not.toBeInTheDocument();
  });

  it("changes an existing guest's group from the details, and says so when someone else changed the guest", async () => {
    const guest = makeGuest({ id: "g1", full_name: "Марко С.", side: "bride", updated_at: "2026-01-01T00:00:00Z" });
    const current = { ...guest, updated_at: "2026-01-02T00:00:00Z" };
    global.fetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? { ok: false, status: 409, json: async () => ({ error: "stale", code: "stale", current }) }
        : { ok: true, status: 200, json: async () => ({ guests: [current], stats, greetings: [], history: [] }) },
    );
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" />);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Марко С." }));
    fireEvent.change(screen.getByLabelText("Група / семејство"), { target: { value: "Колеги" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај група" }));
    await waitFor(() => expect(screen.getByText(/Некој друг веќе го смени гостинот/)).toBeInTheDocument());
    expect(screen.getByLabelText("Група / семејство")).toHaveValue("Колеги");
  });

  it("offers no group filter without groups", () => {
    render(<GuestsClient initialGuests={[makeGuest({ side: "bride" })]} initialStats={stats} eventType="wedding" />);
    expect(screen.queryByLabelText("Филтер по група")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин", expanded: false }));
    expect(screen.getByLabelText("Група / семејство (по желба)")).toBeInTheDocument();
  });

  it("adds a guest on the shared side with a group, preselecting the group's attendance", async () => {
    const added = makeGuest({ id: "g9", full_name: "Нов", side: "shared", group_name: "Семејство Петровски" });
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => added })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ guests: [...list, added], stats }) });
    render(<GuestsClient initialGuests={list} initialStats={stats} eventType="wedding" />);
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин", expanded: false }));
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Нов" } });
    fireEvent.change(screen.getByLabelText("Страна"), { target: { value: "shared" } });
    fireEvent.change(screen.getByLabelText("Група / семејство (по желба)"), { target: { value: "Семејство Петровски" } });
    expect(screen.getByLabelText("Присуство на гостинот")).toHaveValue("restaurant_only");
    fireEvent.click(screen.getByRole("button", { name: /додади гостин/i }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(init.body)).toMatchObject({ side: "shared", group_name: "Семејство Петровски", attendance: "restaurant_only" });
  });

  it("sets a whole group's attendance and shows the derived status", async () => {
    const updated = list.map((g) => (g.group_name === "Семејство Петровски" ? { ...g, attendance: "all_day" as const } : g));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ count: 2 }) })
      .mockResolvedValue({ ok: true, json: async () => ({ guests: updated, stats }) });
    render(<GuestsClient initialGuests={list} initialStats={stats} eventType="wedding" />);
    expect(screen.queryByText(/Цела група/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Филтер по група"), { target: { value: "Семејство Петровски" } });
    expect(screen.getByText(/Група „Семејство Петровски“: 2 гости/)).toBeInTheDocument();
    expect(screen.getByText(/сите само ресторан/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Цела група: цел ден" }));
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/guests/group",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ group: "Семејство Петровски", attendance: "all_day" }) }),
      ),
    );
    await waitFor(() => expect(screen.getByText(/сите цел ден/)).toBeInTheDocument());
    expect(screen.getByRole("status")).toHaveTextContent("2 гости");
  });

  it("asks before overwriting a mixed group, and writes nothing when refused", () => {
    const mixed = list.map((g) => (g.id === "g3" ? { ...g, attendance: "all_day" as const } : g));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    global.fetch = vi.fn();
    render(<GuestsClient initialGuests={mixed} initialStats={stats} eventType="wedding" />);
    fireEvent.change(screen.getByLabelText("Филтер по група"), { target: { value: "Семејство Петровски" } });
    fireEvent.click(screen.getByRole("button", { name: "Цела група: само ресторан" }));
    expect(confirm).toHaveBeenCalledWith("Во групата „Семејство Петровски“ 1 гостин има „Целодневен“. Да ги сменам сите на „Само ресторан“?");
    expect(global.fetch).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("hides the group bar without personal links, and shows the error when the bulk write fails", async () => {
    const { unmount } = render(<GuestsClient initialGuests={list} initialStats={stats} eventType="wedding" personalLinks={false} />);
    fireEvent.change(screen.getByLabelText("Филтер по група"), { target: { value: "Колеги" } });
    expect(screen.queryByText(/Цела група/)).not.toBeInTheDocument();
    unmount();
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: "Не успеа." }) });
    render(<GuestsClient initialGuests={list} initialStats={stats} eventType="wedding" />);
    fireEvent.change(screen.getByLabelText("Филтер по група"), { target: { value: "Колеги" } });
    fireEvent.click(screen.getByRole("button", { name: "Цела група: само ресторан" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Не успеа."));
  });
});

describe("GuestsClient RSVP changes via the invitation link (SEC-021)", () => {
  it("shows when the link last changed a guest's answer (the earlier answer is in the history, 0181)", () => {
    render(
      <GuestsClient
        initialGuests={[makeGuest({ rsvp_status: "declined", rsvp_changed_via_link_at: "2026-10-03T10:15:00Z", rsvp_previous_status: "confirmed" })]}
        initialStats={makeStats({ declined: 1, pending: 0 })}
        eventType="birthday"
      />,
    );
    expect(screen.getByText("Одговор преку поканата", { selector: "dt" })).toBeInTheDocument();
    expect(screen.queryByText(/претходно/)).not.toBeInTheDocument();
  });

  it("offers and counts the 'answer later' status (A2)", () => {
    render(<GuestsClient initialGuests={[makeGuest({ rsvp_status: "later" })]} initialStats={makeStats({ pending: 0, later: 1 })} eventType="birthday" />);
    const select = screen.getByLabelText(/статус за ана петровска/i);
    expect(within(select).getByRole("option", { name: "Ќе одговори подоцна" })).toBeInTheDocument();
    expect(select).toHaveValue("later");
    expect(screen.getByText("Ќе одговорам подоцна / Без одговор 1 (100%)")).toBeInTheDocument();
  });
});

const CLASSIC = "11111111-1111-4111-8111-111111111111";
const POSNO = "22222222-2222-4222-8222-222222222222";
const MENUS = [
  { id: CLASSIC, name: "Класично", count: 0 },
  { id: POSNO, name: "Посно", count: 2 },
];

describe("GuestsClient final list (A7, A8, A17)", () => {
  const list = [
    makeGuest({ id: "g1", full_name: "Ана Петровска", rsvp_status: "confirmed", menu_counts: { [POSNO]: 2 }, invitation_sent_at: "2027-01-01T10:00:00Z", invitation_channel: "viber" }),
    makeGuest({ id: "g2", full_name: "Марко Стојанов", phone: "071999888", rsvp_status: "declined" }),
    makeGuest({ id: "g3", full_name: "Јана Илиева", rsvp_status: "later", invitation_sent_at: "2027-01-01T10:00:00Z", invitation_channel: "link" }),
  ];
  const listStats = makeStats({ menus: MENUS, total: 3, confirmed: 1, declined: 1, later: 1, pending: 0, invitationsSent: 2 });

  function names() {
    return screen.queryAllByRole("button", { name: /^Детали за / }).map((b) => (b.getAttribute("aria-label") ?? "").replace("Детали за ", "") || b.textContent);
  }

  it("searches by name or phone", () => {
    render(<GuestsClient initialGuests={list} initialStats={listStats} eventType="birthday" />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Пребарај гости" }), { target: { value: "марко" } });
    expect(names()).toEqual(["Марко Стојанов"]);
    fireEvent.change(screen.getByRole("searchbox", { name: "Пребарај гости" }), { target: { value: "999" } });
    expect(names()).toEqual(["Марко Стојанов"]);
  });

  it("filters by status, menu and whether the invitation went out", () => {
    render(<GuestsClient initialGuests={list} initialStats={listStats} eventType="birthday" />);
    fireEvent.change(screen.getByLabelText("Филтер по статус"), { target: { value: "later" } });
    expect(names()).toEqual(["Јана Илиева"]);
    fireEvent.change(screen.getByLabelText("Филтер по статус"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Филтер по мени"), { target: { value: POSNO } });
    expect(names()).toEqual(["Ана Петровска"]);
    fireEvent.change(screen.getByLabelText("Филтер по мени"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Филтер по покана"), { target: { value: "unsent" } });
    expect(names()).toEqual(["Марко Стојанов"]);
  });

  it("marks guests whose invitation has not been sent", () => {
    render(<GuestsClient initialGuests={list} initialStats={listStats} eventType="birthday" />);
    const unsent = screen.getByRole("button", { name: "Детали за Марко Стојанов" }).closest("[data-unsent]");
    expect(unsent).toHaveAttribute("data-unsent", "true");
    expect(within(unsent as HTMLElement).getByText("Неиспратена покана")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Детали за Ана Петровска" }).closest("[data-unsent]")).toHaveAttribute("data-unsent", "false");
    expect(screen.getByText("2 / 3")).toBeInTheDocument(); // invitations sent headline
  });

  it("shows the RSVP split as a donut with a text alternative and a legend of counts and percentages", () => {
    render(<GuestsClient initialGuests={list} initialStats={listStats} eventType="birthday" />);
    const chart = screen.getByRole("img", { name: /Одговори од 3 гости/ });
    expect(chart).toHaveAccessibleName(
      "Одговори од 3 гости: Потврдено 1 (34%), Ќе одговорам подоцна / Без одговор 1 (33%), Нема да присуствуваат 1 (33%). Рачно евидентирани гости: 0.",
    );
    expect(screen.getByText("Потврдено 1 (34%)")).toBeInTheDocument();
    expect(screen.getByText("Вкупно гости 3")).toBeInTheDocument();
    expect(screen.getByText("Рачно евидентирани гости 0")).toBeInTheDocument();
  });

  it("opens everything about a guest, including their table when seated", async () => {
    const detailed = makeGuest({
      id: "g9",
      full_name: "Петар Петровски",
      rsvp_status: "confirmed",
      party_size: 3,
      children_count: 1,
      menu_counts: { [CLASSIC]: 2, [POSNO]: 1 },
      allergies: "ореви",
      rsvp_comment: "Честито!",
      email: "petar@example.mk",
    });
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ seat: { table_label: "5", seat_number: 3, room_name: "Сала Лотос" } }) });
    render(<GuestsClient initialGuests={[detailed]} initialStats={makeStats({ menus: MENUS, confirmed: 1, pending: 0 })} eventType="birthday" />);

    fireEvent.click(screen.getByRole("button", { name: "Детали за Петар Петровски" }));
    const dialog = screen.getByRole("dialog", { name: "Петар Петровски" });
    for (const text of ["3 (од кои 1 деца)", "ореви", "Честито!", "petar@example.mk", "Не е испратена"]) {
      expect(within(dialog).getByText(text)).toBeInTheDocument();
    }
    expect(await within(dialog).findByText("Маса 5 · столче 3 · Сала Лотос")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests/g9/seat");

    fireEvent.click(within(dialog).getByRole("button", { name: "Затвори" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says when a guest has no table yet", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ seat: null }) });
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Ана Петровска" }));
    expect(await screen.findByText("Сè уште нема маса")).toBeInTheDocument();
  });
});

describe("GuestsClient CSV (A20)", () => {
  it("links the export download", () => {
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);
    expect(screen.getByRole("link", { name: "Извези CSV" })).toHaveAttribute("href", "/api/couple/guests/export?filter=all");
  });

  it("uploads a CSV, then reloads the list and says how many were added", async () => {
    const imported = makeGuest({ id: "g5", full_name: "Увезен Гостин" });
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ imported: 1, skipped: 1, skippedNames: ["Ана Петровска"] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ guests: [...guests, imported], stats: makeStats({ total: 2 }) }) });
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);

    const file = new File(["Име и презиме\nУвезен Гостин\nАна Петровска\n"], "gosti.csv", { type: "text/csv" });
    fireEvent.change(screen.getByLabelText("Увези CSV"), { target: { files: [file] } });

    expect(await screen.findByText("Увезен Гостин")).toBeInTheDocument();
    expect(screen.getByText("Додадени: 1. Прескокнати (веќе постојат): Ана Петровска.")).toBeInTheDocument();
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("/api/couple/guests/import");
    expect(JSON.parse(init.body)).toEqual({ csv: "Име и презиме\nУвезен Гостин\nАна Петровска\n" });
  });

  it("names the skipped guests, the first 30 and then 'и уште N' (decision 5e)", async () => {
    const names = Array.from({ length: 30 }, (_, i) => `Гостин ${i + 1}`);
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ imported: 0, skipped: 34, skippedNames: names }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ guests, stats }) });
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);

    fireEvent.change(screen.getByLabelText("Увези CSV"), { target: { files: [new File(["Име и презиме\n"], "gosti.csv", { type: "text/csv" })] } });

    const result = await screen.findByText(/Прескокнати \(веќе постојат\)/);
    expect(result).toHaveTextContent(`Додадени: 0. Прескокнати (веќе постојат): ${names.join(", ")} и уште 4.`);
  });

  it("says only how many were added when nobody was skipped", async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ imported: 2, skipped: 0, skippedNames: [] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ guests, stats }) });
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);

    fireEvent.change(screen.getByLabelText("Увези CSV"), { target: { files: [new File(["Име и презиме\n"], "gosti.csv", { type: "text/csv" })] } });

    expect(await screen.findByText("Додадени: 2.")).toBeInTheDocument();
  });
});

describe("GuestsClient when a change is refused", () => {
  it("says why on the page, also while the add form is folded", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: "Не успеа. Обидете се повторно." }) });
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);
    expect(screen.getByRole("button", { name: "Нов гостин", expanded: false })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Увези CSV"), { target: { files: [new File(["Име и презиме\n"], "gosti.csv", { type: "text/csv" })] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Не успеа. Обидете се повторно.");
  });

  it("keeps a refused new guest's reason in the form, next to the button", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: "Внесете име." }) });
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин", expanded: false }));
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Марко С." } });
    const submit = screen.getByRole("button", { name: /додади гостин/i });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent("Внесете име.");
    expect(submit.closest("form")).toContainElement(screen.getByRole("alert"));
  });
});

describe("GuestsClient sending invitations (A9)", () => {
  const share = { slug: "abcDEF123", coupleNames: "Ана и Марко", eventDate: "2027-06-12", venueName: "Сала Лотос", eventType: "wedding", emailEnabled: true };
  const petar = makeGuest({ id: "g7", full_name: "Петар Петровски", phone: "070 123 456", invite_token: "tokPetarXXXXXXXXXXXXXXXX" });
  const link = `${window.location.origin}/invite/abcDEF123?g=tokPetarXXXXXXXXXXXXXXXX`;

  function sentResponse(guest: Guest, channel: string) {
    return { ok: true, json: async () => ({ guests: [{ ...guest, invitation_sent_at: "2027-01-01T10:00:00Z", invitation_channel: channel }] }) };
  }
  const statsResponse = { ok: true, json: async () => ({ guests: [], stats: makeStats({ invitationsSent: 1 }) }) };

  function openSend(name = "Петар Петровски") {
    fireEvent.click(screen.getByRole("button", { name: `Прати покана на ${name}` }));
    return screen.getByRole("dialog", { name: "Прати покана" });
  }

  it("opens a small window of its own: whom it goes to, whether it was sent, and the ways to send", () => {
    global.fetch = vi.fn();
    render(<GuestsClient initialGuests={[{ ...petar, email: "petar@example.mk" }]} initialStats={stats} eventType="wedding" share={share} greetingsEnabled />);

    const dialog = within(openSend());
    for (const text of ["Петар Петровски", "070 123 456", "petar@example.mk", "Не е испратена"]) expect(dialog.getByText(text)).toBeInTheDocument();
    for (const name of ["WhatsApp", "Viber", "SMS"]) expect(dialog.getByRole("link", { name })).toBeInTheDocument();
    for (const name of ["Email", "Копирај линк"]) expect(dialog.getByRole("button", { name })).toBeInTheDocument();
    // Nothing of the guest's card in it, and nothing read for that card.
    expect(dialog.queryByLabelText("Присуство на гостинот")).not.toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("says what a press does: the apps open with the message ready, the app's own email leaves at once", () => {
    const withEmail = { ...petar, email: "petar@example.mk" };
    for (const [guest, emailEnabled, text] of [
      [petar, true, "WhatsApp, Viber и SMS се отвораат со готова порака."],
      [withEmail, true, "WhatsApp, Viber и SMS се отвораат со готова порака. Email се испраќа веднаш."],
      [withEmail, false, "WhatsApp, Viber, SMS и Email се отвораат со готова порака."],
    ] as const) {
      const { unmount } = render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={{ ...share, emailEnabled }} />);
      expect(within(openSend()).getByText(text)).toBeInTheDocument();
      unmount();
    }
  });

  it("goes on to the sending from the guest's details", () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ seat: null }) });
    render(<GuestsClient initialGuests={[petar]} initialStats={stats} eventType="wedding" share={share} />);

    fireEvent.click(screen.getByRole("button", { name: "Детали за Петар Петровски" }));
    const details = within(screen.getByRole("dialog", { name: "Петар Петровски" }));
    expect(details.queryByRole("link", { name: "WhatsApp" })).not.toBeInTheDocument();
    fireEvent.click(details.getByRole("button", { name: "Прати покана" }));
    expect(screen.getAllByRole("dialog")).toEqual([screen.getByRole("dialog", { name: "Прати покана" })]);
  });

  it("opens WhatsApp with the personal message and marks the guest sent", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(sentResponse(petar, "whatsapp")).mockResolvedValueOnce(statsResponse);
    render(<GuestsClient initialGuests={[petar]} initialStats={stats} eventType="wedding" share={share} />);

    const dialog = openSend();
    const whatsapp = within(dialog).getByRole("link", { name: "WhatsApp" });
    expect(whatsapp.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/38970123456\?text=/);
    expect(decodeURIComponent(whatsapp.getAttribute("href")!.split("text=")[1])).toContain(link);

    fireEvent.click(whatsapp);
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/guests/sent",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ guest_ids: ["g7"], channel: "whatsapp" }) }),
      ),
    );
    await waitFor(() => expect(screen.queryByText("Неиспратена покана")).not.toBeInTheDocument());
    expect(within(dialog).getByText(/Испратена .* преку WhatsApp/)).toBeInTheDocument();
  });

  it("copies the personal link and marks it sent by link", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    global.fetch = vi.fn().mockResolvedValueOnce(sentResponse(petar, "link")).mockResolvedValueOnce(statsResponse);
    render(<GuestsClient initialGuests={[petar]} initialStats={stats} eventType="wedding" share={share} />);

    fireEvent.click(screen.getByRole("button", { name: "Прати покана на Петар Петровски" }));
    fireEvent.click(await screen.findByRole("button", { name: "Копирај линк" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(link));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests/sent", expect.objectContaining({ body: JSON.stringify({ guest_ids: ["g7"], channel: "link" }) })));
  });

  it("emails through the app when email is set up, else offers a mail link", async () => {
    const withEmail = { ...petar, email: "petar@example.mk" };
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ sent: 1, already: 0, skipped: 0, failed: 0 }) })
      .mockResolvedValue({ ok: true, json: async () => ({ guests: [{ ...withEmail, invitation_sent_at: "2027-01-01T10:00:00Z", invitation_channel: "email" }], stats: makeStats({ invitationsSent: 1 }) }) });
    const { unmount } = render(<GuestsClient initialGuests={[withEmail]} initialStats={stats} eventType="wedding" share={share} />);
    fireEvent.click(screen.getByRole("button", { name: "Прати покана на Петар Петровски" }));
    fireEvent.click(await screen.findByRole("button", { name: "Email" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests/email", expect.objectContaining({ body: JSON.stringify({ guest_ids: ["g7"] }) })));
    unmount();

    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ seat: null }) });
    render(<GuestsClient initialGuests={[withEmail]} initialStats={stats} eventType="wedding" share={{ ...share, emailEnabled: false }} />);
    fireEvent.click(screen.getByRole("button", { name: "Прати покана на Петар Петровски" }));
    const mail = await screen.findByRole("link", { name: "Email" });
    expect(mail.getAttribute("href")).toMatch(/^mailto:petar@example\.mk\?subject=/);
  });

  it("says in one sentence whether the one email left", async () => {
    const withEmail = { ...petar, email: "petar@example.mk" };
    for (const [answer, role, text] of [
      [{ sent: 1 }, "status", "Поканата за Петар Петровски е испратена."],
      [{ failed: 1 }, "alert", "Поканата за Петар Петровски не е испратена. Проверете ја адресата и обидете се повторно."],
      [{ already: 1 }, "status", "Петар Петровски веќе ја има поканата."],
      [{ skipped: 1 }, "alert", "Петар Петровски нема Email адреса."],
    ] as const) {
      global.fetch = vi.fn(async (url: string) => ({
        ok: true,
        json: async () => (url === "/api/couple/guests/email" ? Object.assign({ sent: 0, already: 0, skipped: 0, failed: 0 }, answer) : { guests: [withEmail], stats }),
      })) as unknown as typeof fetch;
      const { unmount } = render(<GuestsClient initialGuests={[withEmail]} initialStats={stats} eventType="wedding" share={share} />);
      const dialog = within(openSend());
      fireEvent.click(dialog.getByRole("button", { name: "Email" }));
      expect(await dialog.findByRole(role)).toHaveTextContent(text);
      unmount();
    }
  });

  it("asks for the invitation first when there is none", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ seat: null }) });
    render(<GuestsClient initialGuests={[petar]} initialStats={stats} eventType="wedding" share={{ ...share, slug: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "Прати покана на Петар Петровски" }));
    expect(await screen.findByText(/Прво направете покана/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "WhatsApp" })).not.toBeInTheDocument();
  });

  it("sends to all unsent guests at once: copy every link, or email those with an address", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const jana = makeGuest({ id: "g8", full_name: "Јана Илиева", email: "jana@example.mk", invite_token: "tokJanaXXXXXXXXXXXXXXXXX" });
    const done = makeGuest({ id: "g9", full_name: "Веќе Испратен", invitation_sent_at: "2027-01-01T10:00:00Z", invitation_channel: "sms" });
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ guests: [], stats, sent: 1, skipped: 0, failed: 0 }) });
    render(<GuestsClient initialGuests={[petar, jana, done]} initialStats={stats} eventType="wedding" share={share} />);

    fireEvent.click(screen.getByRole("button", { name: "Масовно праќање" }));
    const dialog = screen.getByRole("dialog", { name: "Масовно праќање" });
    expect(within(dialog).getByText("2 гости без испратена покана")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Копирај ги сите линкови" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`Петар Петровски: ${link}\nЈана Илиева: ${window.location.origin}/invite/abcDEF123?g=tokJanaXXXXXXXXXXXXXXXXX`),
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests/sent", expect.objectContaining({ body: JSON.stringify({ guest_ids: ["g7", "g8"], channel: "link" }) })));

    fireEvent.click(within(dialog).getByRole("button", { name: "Прати email на сите со адреса (1)" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests/email", expect.objectContaining({ body: JSON.stringify({ guest_ids: ["g8"] }) })));
  });

  it("asks for a second sending only from the guest who already has the invitation", async () => {
    const sentBefore = { ...petar, email: "petar@example.mk", invitation_sent_at: "2027-01-01T10:00:00Z", invitation_channel: "whatsapp" as const };
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ seat: null, guests: [sentBefore], stats, sent: 1, already: 0, skipped: 0, failed: 0 }) });
    render(<GuestsClient initialGuests={[sentBefore]} initialStats={stats} eventType="wedding" share={share} />);

    const dialog = within(openSend());
    expect(dialog.getByText(/^Испратена .*2027.* преку WhatsApp$/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Email" }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests/email", expect.objectContaining({ body: JSON.stringify({ guest_ids: ["g7"], resend: true }) })));
  });

  it("says where it was pressed why the email did not go out, and forgets it for the next guest", async () => {
    const withEmail = { ...petar, email: "petar@example.mk" };
    global.fetch = vi.fn(async (url: string) =>
      url === "/api/couple/guests/email"
        ? { ok: false, json: async () => ({ error: "Премногу обиди. Обидете се повторно подоцна." }) }
        : { ok: true, json: async () => ({ seat: null, guests: [withEmail], stats }) },
    ) as unknown as typeof fetch;
    render(<GuestsClient initialGuests={[withEmail]} initialStats={stats} eventType="wedding" share={share} />);

    const dialog = openSend();
    fireEvent.click(within(dialog).getByRole("button", { name: "Email" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Премногу обиди. Обидете се повторно подоцна.");

    fireEvent.click(within(dialog).getByRole("button", { name: "Затвори" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Премногу обиди. Обидете се повторно подоцна.");
    fireEvent.click(screen.getByRole("button", { name: "Детали за Петар Петровски" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  describe("to a long list by email", () => {
    const many = Array.from({ length: 120 }, (_, i) => makeGuest({ id: `m${i}`, full_name: `Гостин ${i}`, email: `m${i}@example.mk`, invite_token: `tok-m${i}` }));
    const posted = () =>
      (global.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => url === "/api/couple/guests/email").map(([, init]) => (JSON.parse(init.body) as { guest_ids: string[] }).guest_ids);

    /** The server: `answers[n]` for the n-th part; the list itself comes back without the guests already reached. */
    function server(answers: (Record<string, unknown> | { error: string })[]) {
      const left = answers.slice();
      let reached = 0;
      global.fetch = vi.fn(async (url: string) => {
        if (url !== "/api/couple/guests/email") return { ok: true, json: async () => ({ guests: many.slice(reached), stats }) };
        const answer = left.shift()!;
        if ("error" in answer) return { ok: false, json: async () => answer };
        reached += 50;
        return { ok: true, json: async () => answer };
      }) as unknown as typeof fetch;
    }

    function pressEmailAll() {
      render(<GuestsClient initialGuests={many} initialStats={stats} eventType="wedding" share={share} />);
      fireEvent.click(screen.getByRole("button", { name: "Масовно праќање" }));
      const button = screen.getByRole("button", { name: "Прати email на сите со адреса (120)" });
      fireEvent.click(button);
      return button;
    }

    it("shows ten guests at a time, the next ones on request", () => {
      render(<GuestsClient initialGuests={many} initialStats={stats} eventType="wedding" share={share} />);
      fireEvent.click(screen.getByRole("button", { name: "Масовно праќање" }));
      const dialog = within(screen.getByRole("dialog", { name: "Масовно праќање" }));
      expect(dialog.getAllByRole("listitem")).toHaveLength(10);
      fireEvent.click(dialog.getByRole("button", { name: "Прикажи уште 10" }));
      expect(dialog.getAllByRole("listitem")).toHaveLength(20);
    });

    it("sends it in parts, so one long request cannot be cut off, and reports the total", async () => {
      server([
        { sent: 48, already: 1, skipped: 0, failed: 1 },
        { sent: 50, already: 0, skipped: 0, failed: 0 },
        { sent: 18, already: 0, skipped: 0, failed: 2 },
      ]);
      const button = pressEmailAll();
      expect(button).toBeDisabled();

      expect(await screen.findByText("Испратени email покани: 116. Без email адреса: 0. Неуспешни: 3. Веќе испратени: 1.")).toBeInTheDocument();
      expect(posted().map((ids) => ids.length)).toEqual([50, 50, 20]);
      expect(posted().flat()).toEqual(many.map((g) => g.id));
    });

    it("stops at a refusal, says why, and shows who is still left", async () => {
      server([{ sent: 50, already: 0, skipped: 0, failed: 0 }, { error: "Премногу обиди. Обидете се повторно подоцна." }]);
      pressEmailAll();

      expect(await screen.findByText("Премногу обиди. Обидете се повторно подоцна.")).toBeInTheDocument();
      expect(posted()).toHaveLength(2);
      expect(await screen.findByRole("button", { name: "Прати email на сите со адреса (70)" })).toBeEnabled();
      expect(screen.queryByText(/Испратени email покани/)).not.toBeInTheDocument();
    });
  });
});

describe("GuestsClient without personal invite links in the package", () => {
  it("offers no sending, and says why in the details", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ seat: null }) });
    const share = { slug: "abcDEF123", coupleNames: "Ана и Марко", eventDate: "2027-06-12", venueName: "Сала", eventType: "wedding", emailEnabled: true };
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" share={share} sendingEnabled={false} />);
    expect(screen.queryByRole("button", { name: /Прати покана на/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Масовно праќање" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Детали за Ана Петровска" }));
    const dialog = await screen.findByRole("dialog", { name: "Ана Петровска" });
    expect(within(dialog).getByText("Праќањето покани не е вклучено во вашиот пакет.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("link", { name: "WhatsApp" })).not.toBeInTheDocument();
  });
});


describe("GuestsClient greetings in the details (A7)", () => {
  function routeFetch(greetings: unknown[]) {
    return vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (String(url).endsWith("/greetings") ? { greetings } : { seat: null }),
    }));
  }

  it("shows what the guest wrote, with their video", async () => {
    global.fetch = routeFetch([
      { id: "gr1", firstName: "Ана", lastName: "Петровска", message: "Честито, мили наши!", videoUrl: "https://cdn.example/v.mp4", hidden: false, createdAt: "2027-06-12T20:00:00Z" },
    ]) as never;
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" greetingsEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Ана Петровска" }));
    const dialog = await screen.findByRole("dialog", { name: "Ана Петровска" });
    expect(await within(dialog).findByText("Честито, мили наши!")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Видео честитка" })).toHaveAttribute("href", "https://cdn.example/v.mp4");
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests/g1/greetings");
  });

  it("says when there is none, and asks nothing when the package has no greetings", async () => {
    global.fetch = routeFetch([]) as never;
    const { unmount } = render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" greetingsEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Ана Петровска" }));
    expect(await screen.findByText("Сè уште нема честитка")).toBeInTheDocument();
    unmount();

    global.fetch = routeFetch([]) as never;
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" />);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Ана Петровска" }));
    await screen.findByRole("dialog", { name: "Ана Петровска" });
    expect(screen.queryByText("Честитка")).not.toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalledWith("/api/couple/guests/g1/greetings");
  });
});

describe("GuestsClient menu counts", () => {
  const done = makeGuest({ id: "g1", full_name: "Ана", rsvp_status: "confirmed", party_size: 4, menu_counts: { [CLASSIC]: 3, [POSNO]: 1 } });
  const incomplete = makeGuest({ id: "g2", full_name: "Борис", rsvp_status: "confirmed", party_size: 2, menu_counts: { [CLASSIC]: 1 } });
  const declined = makeGuest({ id: "g3", full_name: "Васил", rsvp_status: "declined" });
  const statsTwo = makeStats({
    total: 3,
    confirmed: 2,
    declined: 1,
    pending: 0,
    menus: [
      { id: CLASSIC, name: "Класично", count: 4 },
      { id: POSNO, name: "Посно", count: 1 },
    ],
    notDone: [{ id: "g2", full_name: "Борис" }],
  });
  const names = () => screen.queryAllByRole("button", { name: /^Детали за / }).map((b) => (b.getAttribute("aria-label") ?? "").replace("Детали за ", "") || b.textContent);

  it('guest row shows "Класично 3 · Посно 1" or "Нема избрано мени"', () => {
    render(<GuestsClient initialGuests={[done, incomplete, declined]} initialStats={statsTwo} eventType="birthday" />);
    expect(screen.getByText(/Класично 3 · Посно 1/)).toBeInTheDocument();
    // Only the unfinished guest's row says so (the filter option has the same words).
    expect(screen.getAllByText("Нема избрано мени", { selector: "dd" })).toHaveLength(1);
  });

  it("filters by an event menu or by guests with no menu chosen", () => {
    render(<GuestsClient initialGuests={[done, incomplete, declined]} initialStats={statsTwo} eventType="birthday" />);
    const filter = screen.getByLabelText("Филтер по мени");
    fireEvent.change(filter, { target: { value: POSNO } });
    expect(names()).toEqual(["Ана"]);
    fireEvent.change(filter, { target: { value: CLASSIC } });
    expect(names()).toEqual(["Ана", "Борис"]);
    fireEvent.change(filter, { target: { value: "none" } });
    expect(names()).toEqual(["Борис"]);
  });

  it("0180: counts the yes-guests who need to choose a menu, and one tap filters to them", () => {
    render(<GuestsClient initialGuests={[done, incomplete, declined]} initialStats={statsTwo} eventType="birthday" />);
    expect(screen.getByRole("option", { name: "Треба да изберат мени (1)" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Треба да изберат мени: 1" }));
    expect(screen.getByLabelText("Филтер по мени")).toHaveValue("none");
    expect(names()).toEqual(["Борис"]);
    expect(screen.queryByRole("button", { name: "Треба да изберат мени: 1" })).not.toBeInTheDocument();
  });

  it("0181: the venue changed the menus - a warning with the count, one tap filters to those guests", () => {
    render(<GuestsClient initialGuests={[done, incomplete, declined]} initialStats={{ ...statsTwo, menuRechoose: 1 }} eventType="birthday" />);
    expect(screen.getByText("Променето мени - 1 гостин да избере повторно")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Прикажи ги" }));
    expect(screen.getByLabelText("Филтер по мени")).toHaveValue("none");
    expect(names()).toEqual(["Борис"]);
  });

  it("0181: opens filtered when the home page's warning links here", () => {
    render(<GuestsClient initialGuests={[done, incomplete, declined]} initialStats={statsTwo} eventType="birthday" initialMenuFilter="none" />);
    expect(names()).toEqual(["Борис"]);
  });

  it("0181: a kept choice of a declined guest is on no menu's list and shows no menus", () => {
    const keptDeclined = makeGuest({ id: "g4", full_name: "Гоце", rsvp_status: "declined", party_size: 1, menu_counts: { [POSNO]: 1 } });
    render(<GuestsClient initialGuests={[done, keptDeclined]} initialStats={statsTwo} eventType="birthday" />);
    fireEvent.change(screen.getByLabelText("Филтер по мени"), { target: { value: POSNO } });
    expect(names()).toEqual(["Ана"]);
  });

  it("0180: shows the venue's answer deadline", () => {
    render(
      <GuestsClient initialGuests={[done]} initialStats={statsTwo} eventType="birthday" deadlineText="Гостите можат да одговорат до 28.05.2027." />,
    );
    expect(screen.getByText("Гостите можат да одговорат до 28.05.2027.")).toBeInTheDocument();
  });

  it("summary shows totals and how many have answered", () => {
    render(<GuestsClient initialGuests={[done, incomplete, declined]} initialStats={statsTwo} eventType="birthday" />);
    expect(screen.getByText(/Класично 4 · Посно 1/)).toBeInTheDocument();
    expect(screen.getByText(/^Одговориле \d+ \/ \d+$/)).toBeInTheDocument();
  });

  it("GuestDetail edits counts only when 2+ menus", async () => {
    const updated = { ...incomplete, menu_counts: { [CLASSIC]: 1, [POSNO]: 1 } };
    global.fetch = vi.fn((url: string) =>
      Promise.resolve({ ok: true, json: async () => (url.endsWith("/seat") ? { seat: null } : url.includes("/api/couple/guests/g2") ? updated : { guests: [updated], stats: statsTwo }) }),
    ) as unknown as typeof fetch;
    const { unmount } = render(<GuestsClient initialGuests={[incomplete]} initialStats={statsTwo} eventType="birthday" />);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Борис" }));
    const dialog = screen.getByRole("dialog", { name: "Борис" });
    fireEvent.change(within(dialog).getByLabelText("Посно"), { target: { value: "1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Зачувај мени" }));
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/guests/g2",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ type: "menus", counts: { [CLASSIC]: 1, [POSNO]: 1 }, no_meal_count: 0 }) }),
      ),
    );
    unmount();

    render(<GuestsClient initialGuests={[incomplete]} initialStats={makeStats({ menus: [{ id: CLASSIC, name: "Класично", count: 2 }] })} eventType="birthday" />);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Борис" }));
    expect(within(screen.getByRole("dialog", { name: "Борис" })).queryByRole("button", { name: "Зачувај мени" })).not.toBeInTheDocument();
  });

  describe("new guest replies", () => {
    const two = [makeGuest({ id: "g1", full_name: "Ана Петровска" }), makeGuest({ id: "g2", full_name: "Борис Илиев" })];
    const upTo = "2026-10-30T10:00:00.123456+00:00";

    it("badges only guests with an unseen reply and filters to them with Само нови", () => {
      render(<GuestsClient initialGuests={two} initialStats={stats} eventType="other" newGuestIds={["g2"]} newestReplyAt={upTo} />);
      expect(screen.getAllByText("Ново")).toHaveLength(1);
      fireEvent.click(screen.getByLabelText("Само нови"));
      expect(screen.queryByText("Ана Петровска")).toBeNull();
      expect(screen.getByText("Борис Илиев")).toBeInTheDocument();
    });

    it("Означи ги како видени posts guest_replies with the newest reply time, then refreshes", async () => {
      const fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) } as Response));
      vi.stubGlobal("fetch", fetchMock);
      render(<GuestsClient initialGuests={two} initialStats={stats} eventType="other" newGuestIds={["g2"]} newestReplyAt={upTo} />);
      fireEvent.click(screen.getByRole("button", { name: "Означи ги како видени" }));
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("/api/couple/changes/seen");
      expect(JSON.parse(init.body as string)).toEqual({ section: "guest_replies", up_to: upTo });
      vi.unstubAllGlobals();
    });

    it("still offers Означи ги како видени when a new reply has no guest row", () => {
      render(<GuestsClient initialGuests={two} initialStats={stats} eventType="other" newGuestIds={[]} newestReplyAt={upTo} />);
      expect(screen.queryByText("Ново")).toBeNull();
      expect(screen.queryByLabelText("Само нови")).toBeNull();
      expect(screen.getByRole("button", { name: "Означи ги како видени" })).toBeInTheDocument();
    });

    it("hides the badge, toggle and button when nothing is new", () => {
      render(<GuestsClient initialGuests={two} initialStats={stats} eventType="other" newGuestIds={[]} newestReplyAt={null} />);
      expect(screen.queryByText("Ново")).toBeNull();
      expect(screen.queryByLabelText("Само нови")).toBeNull();
      expect(screen.queryByRole("button", { name: "Означи ги како видени" })).toBeNull();
    });
  });
});
