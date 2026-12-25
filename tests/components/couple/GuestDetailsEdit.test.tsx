import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { GuestsClient } from "@/components/couple/GuestsClient";
import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";
import type { Guest, GuestStats } from "@/lib/couple/guests";

// T1.2: a guest's details are edited in place (no delete and re-add), a refused
// save says so, the reminder follows the list, and after the event the page is
// only looked at.

const guest: Guest = {
  id: "g1",
  event_id: "e1",
  full_name: "Ана Петровска",
  phone: "070 111 222",
  email: "stara@example.mk",
  party_size: 2,
  rsvp_status: "confirmed",
  notes: null,
  side: "bride",
  group_name: "Роднини",
  invite_token: "tok-g1-xxxxxxxxxxxxxxxxxx",
  children_count: 0,
  menu_counts: {},
  allergies: null,
  rsvp_comment: null,
  invitation_sent_at: null,
  invitation_channel: null,
  attendance: "all_day",
  updated_at: "2026-12-01T10:00:00.000Z",
} as Guest;
const stats = {
  total: 1, confirmed: 1, declined: 0, pending: 0, invited: 0, later: 0, totalAttending: 2, childrenAttending: 0,
  noMeal: 0, menuRechoose: 0, menus: [], notDone: [], invitationsSent: 0, allergyNotes: [],
} as unknown as GuestStats;
const share = { slug: "abc", coupleNames: "Ана и Марко", eventDate: "2027-06-15", venueName: "Сала", eventType: "wedding", emailEnabled: true, menuCount: 0 };
const reminder = { sendAt: "2099-06-01T08:00:00.000Z", status: "scheduled" as const, isDefault: true, sentAt: null, sentCount: 0 };

const fetchMock = vi.fn();
let patchReply: () => { ok: boolean; status: number; json: () => Promise<unknown> };
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return patchReply();
    if (url === "/api/couple/guests") return { ok: true, status: 200, json: async () => ({ guests: [guest], stats }) };
    return { ok: true, status: 200, json: async () => ({ seat: null, greetings: [] }) };
  });
  vi.stubGlobal("fetch", fetchMock);
});
const sent = () => {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
  return { url: call[0], body: JSON.parse(String(call[1].body)) };
};
const open = () => {
  fireEvent.click(screen.getByRole("button", { name: "Детали за Ана Петровска" }));
  return within(screen.getByRole("dialog"));
};

describe("Измени податоци", () => {
  it("saves a corrected email with the loaded version and the other fields unchanged", async () => {
    patchReply = () => ({ ok: true, status: 200, json: async () => ({ ...guest, email: "nova@example.mk", updated_at: "2026-12-02T10:00:00.000Z" }) });
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} />);
    const dialog = open();
    fireEvent.click(dialog.getByRole("button", { name: "Измени податоци" }));
    const form = within(dialog.getByRole("form", { name: "Измени податоци" }));
    expect(form.getByLabelText("Email")).toHaveValue("stara@example.mk");
    fireEvent.change(form.getByLabelText("Email"), { target: { value: " nova@example.mk " } });
    fireEvent.click(form.getByRole("button", { name: "Зачувај податоци" }));

    await waitFor(() => expect(dialog.getByText("nova@example.mk")).toBeInTheDocument());
    expect(dialog.queryByRole("form", { name: "Измени податоци" })).not.toBeInTheDocument();
    expect(sent()).toEqual({
      url: "/api/couple/guests/g1",
      body: {
        full_name: "Ана Петровска", phone: "070 111 222", email: "nova@example.mk", notes: null, party_size: 2, side: "bride",
        group_name: "Роднини", attendance: "all_day", invited_party_size: null, updated_at: "2026-12-01T10:00:00.000Z",
      },
    });
  });

  it("a guest someone else changed is not overwritten: the message shows and the typed text stays", async () => {
    const theirs = { ...guest, phone: "071 999 999", updated_at: "2026-12-03T10:00:00.000Z" };
    patchReply = () => ({ ok: false, status: 409, json: async () => ({ error: "x", current: theirs }) });
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} />);
    const dialog = open();
    fireEvent.click(dialog.getByRole("button", { name: "Измени податоци" }));
    fireEvent.change(dialog.getByLabelText("Email"), { target: { value: "nova@example.mk" } });
    fireEvent.click(dialog.getByRole("button", { name: "Зачувај податоци" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Некој друг веќе го смени гостинот");
    expect(dialog.getByLabelText("Email")).toHaveValue("nova@example.mk");
    // Their version stands in the form itself: the form is all the window shows.
    expect(within(dialog.getByRole("form")).getByRole("status")).toHaveTextContent("Сега е запишано: Ана Петровска · 071 999 999 · stara@example.mk.");
  });

  it("the group's refused save keeps its message and the typed group", async () => {
    const theirs = { ...guest, group_name: "Колеги", updated_at: "2026-12-03T10:00:00.000Z" };
    patchReply = () => ({ ok: false, status: 409, json: async () => ({ error: "x", current: theirs }) });
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} />);
    const dialog = open();
    const field = dialog.getByRole("textbox", { name: /Група/ });
    fireEvent.change(field, { target: { value: "Кумови" } });
    fireEvent.click(dialog.getByRole("button", { name: "Зачувај група" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Некој друг веќе го смени гостинот");
    expect(dialog.getByRole("textbox", { name: /Група/ })).toHaveValue("Кумови");
  });

  it("the attendance's refused save says why the choice went back", async () => {
    patchReply = () => ({ ok: false, status: 409, json: async () => ({ error: "x", current: { ...guest, updated_at: "2026-12-03T10:00:00.000Z" } }) });
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} />);
    const dialog = open();
    fireEvent.change(dialog.getByLabelText("Присуство на гостинот"), { target: { value: "restaurant_only" } });
    expect(await dialog.findByRole("alert")).toHaveTextContent("Некој друг веќе го смени гостинот");
  });
});

describe("the guest's details", () => {
  it.each([
    ["Измени податоци", "Откажи"],
    ["Внеси одговор", "Откажи"],
  ])("„%s“ opens a form that takes the focus, and „%s“ gives the focus back to its button", (name, cancel) => {
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} />);
    const dialog = open();
    fireEvent.click(dialog.getByRole("button", { name }));
    const form = dialog.getByRole("form", { name });
    expect(form).toHaveFocus();
    expect(within(form).getByRole("heading", { name })).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: cancel }));
    expect(dialog.getByRole("button", { name })).toHaveFocus();
  });

  it("a saved answer gives the focus back to its button too", async () => {
    const answered = { ...guest, rsvp_status: "declined", party_size: 1, updated_at: "2026-12-04T10:00:00.000Z" };
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} />);
    const dialog = open();
    fireEvent.click(dialog.getByRole("button", { name: "Внеси одговор" }));
    fireEvent.click(dialog.getByRole("button", { name: "Одбиен" }));
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => ({
      ok: true, status: 200, json: async () => (init?.method === "POST" ? answered : url === "/api/couple/guests" ? { guests: [answered], stats } : { seat: null }),
    }));
    fireEvent.click(dialog.getByRole("button", { name: "Зачувај одговор" }));
    await waitFor(() => expect(dialog.getByText("Одбиен")).toBeInTheDocument());
    expect(dialog.getByRole("button", { name: "Внеси одговор" })).toHaveFocus();
  });

  it("every action has the look of a button, and the group offers saving only once it is changed", () => {
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} />);
    const dialog = open();
    expect(dialog.queryByRole("button", { name: "Зачувај група" })).not.toBeInTheDocument();
    fireEvent.change(dialog.getByRole("textbox", { name: /Група/ }), { target: { value: "Кумови" } });
    fireEvent.change(dialog.getByRole("spinbutton", { name: "Поканети лица" }), { target: { value: "3" } });
    const names = ["Измени податоци", "Внеси одговор", "Прати покана", "Зачувај група", "Зачувај", "Прикажи"];
    for (const name of names) expect(dialog.getByRole("button", { name }).className, name).toMatch(/\bbtn-(ghost|gold)\b/);
  });
});

describe("the reminder under the list", () => {
  it("drops a guest from the by-hand list as soon as the list has their email", async () => {
    const noEmail = { ...guest, email: null };
    patchReply = () => ({ ok: true, status: 200, json: async () => ({ ...noEmail, email: "nova@example.mk" }) });
    render(<GuestsClient initialGuests={[noEmail]} initialStats={stats} eventType="wedding" share={share} reminder={reminder} />);
    expect(screen.getByText("Прати рачно (1)")).toBeInTheDocument();
    const dialog = open();
    fireEvent.click(dialog.getByRole("button", { name: "Измени податоци" }));
    fireEvent.change(dialog.getByLabelText("Email"), { target: { value: "nova@example.mk" } });
    fireEvent.click(dialog.getByRole("button", { name: "Зачувај податоци" }));
    await waitFor(() => expect(screen.queryByText(/Прати рачно/)).not.toBeInTheDocument());
  });

  it("cannot be saved twice while the first save is on its way", async () => {
    let finish: (value: unknown) => void = () => undefined;
    patchReply = () => ({ ok: true, status: 200, json: () => new Promise((resolve) => (finish = resolve)) });
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} reminder={reminder} />);
    fireEvent.click(screen.getByRole("button", { name: "Зачувај потсетник" }));
    const button = await screen.findByRole("button", { name: "Се зачувува..." });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest("form")!);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    finish(reminder);
    expect(await screen.findByText("Потсетникот е зачуван.")).toBeInTheDocument();
  });
});

describe("after the event (read-only)", () => {
  it("shows the list, the details and the export, and nothing that changes or sends", () => {
    render(
      <ReadOnlyProvider value={true}>
        <GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} reminder={reminder} />
      </ReadOnlyProvider>,
    );
    expect(screen.getByRole("link", { name: "Извези CSV" })).toBeInTheDocument();
    for (const name of [/^Избриши/, /^Прати покана/, /^Масовно/, /^Акции за/, "Зачувај потсетник"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Статус за Ана Петровска")).not.toBeInTheDocument();
    expect(screen.queryByText("Увези CSV")).not.toBeInTheDocument();
    const dialog = open();
    expect(dialog.getByText("stara@example.mk")).toBeInTheDocument();
    for (const name of ["Измени податоци", "Внеси одговор", "Зачувај група", "WhatsApp"]) expect(dialog.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(dialog.queryByRole("link", { name: "WhatsApp" })).not.toBeInTheDocument();
  });
});

describe("CSV export and import", () => {
  it("the CSV link carries the chosen filter, like Excel", () => {
    render(<GuestsClient initialGuests={[guest]} initialStats={stats} eventType="wedding" share={share} />);
    fireEvent.change(screen.getByLabelText("Кои гости да се извезат"), { target: { value: "side:bride" } });
    expect(screen.getByRole("link", { name: "Извези CSV" })).toHaveAttribute("href", "/api/couple/guests/export?filter=side%3Abride");
  });

  it("after an import says which columns were read and which were left out", async () => {
    render(<GuestsClient initialGuests={[]} initialStats={stats} eventType="wedding" share={share} />);
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/couple/guests/import"
        ? { ok: true, status: 200, json: async () => ({ imported: 1, skipped: 0, columns: { recognised: ["Име", "Телефон"], ignored: ["Адреса"] } }) }
        : { ok: true, status: 200, json: async () => ({ guests: [guest], stats }) },
    );
    const file = new File(["Име;Телефон;Адреса\nАна;070;x\n"], "gosti.csv", { type: "text/csv" });
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
    expect(await screen.findByRole("status")).toHaveTextContent("Додадени: 1. Препознаени колони: Име, Телефон. Прескокнати колони: Адреса.");
  });
});
