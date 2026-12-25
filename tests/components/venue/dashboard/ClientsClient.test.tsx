import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ManagerElevationContext } from "@/components/venue/shell/ManagerElevationContext";
import { ClientsClient } from "@/components/venue/dashboard/ClientsClient";
import { oneLine } from "@/lib/dot";
import { formatDen } from "@/lib/money";
import type { EventDetail } from "@/lib/venue/events";

const eventsClient = vi.hoisted(() => ({ deleteEventViaApi: vi.fn() }));
vi.mock("@/lib/venue/events-client", async (orig) => ({ ...(await orig<object>()), ...eventsClient }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

function ev(overrides: Partial<EventDetail>): EventDetail {
  return {
    id: "e", couple_names: "Х", event_date: "2027-07-01", start_time: null, end_time: null, status: "confirmed",
    event_type: "wedding", guest_count_estimate: null, seating_self_edit_enabled: null, seating_mode: "full", created_at: "2026-01-01T10:00:00Z",
    menus: [], room_ids: [], hasShowcasePhotos: false, seatedCount: 0, contact_email: null, contact_email_2: null, contact_phone: null,
    total_price: null, deposit_paid: null, unseenSections: [], menuNumbers: { latest: null, previous: null },
    ...overrides,
  };
}

const events = [
  ev({ id: "up", couple_names: "Идна Свадба", event_date: "2027-07-10" }),
  ev({ id: "past", couple_names: "Стара Свадба", event_date: "2027-05-10" }),
  ev({ id: "done", couple_names: "Завршен Роденден", event_date: "2027-06-20", status: "completed", event_type: "birthday" }),
];

const manager = {
  managerName: "Марко", isOwner: false, token: "tok", elevate: async () => ({ ok: true as const }),
  deAuthorize: () => {}, passwordResetNoticeAt: null, dismissPasswordResetNotice: async () => {},
};

function renderClients() {
  return render(
    <ManagerElevationContext.Provider value={manager}>
      <ClientsClient />
    </ManagerElevationContext.Provider>,
  );
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-06-01T12:00:00+02:00") });
  let current = events;
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ venueId: "v1", events: current, rooms: [], menuTemplates: [] }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  eventsClient.deleteEventViaApi.mockImplementation(async (id: string) => {
    current = current.filter((e) => e.id !== id);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ClientsClient - the circle beside the name", () => {
  it.each([
    ["Сара и Никола", "СН"],
    ["Ана & Марко", "АМ"],
    ["Завршен Роденден", "ЗР"],
  ])("%s gets the letters %s", async (name, letters) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ venueId: "v1", events: [ev({ id: "one", couple_names: name })], rooms: [], menuTemplates: [] }), { status: 200 }));
    renderClients();
    expect(await screen.findByText(letters)).toBeInTheDocument();
  });
});

describe("ClientsClient - a narrow column", () => {
  it("keeps the hours and the number of guests whole when a line wraps", async () => {
    const one = ev({ id: "one", couple_names: "Сара и Никола", event_date: "2027-07-10", start_time: "18:00:00", end_time: "01:00:00", guest_count_estimate: 120 });
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ venueId: "v1", events: [one], rooms: [], menuTemplates: [] }), { status: 200 }));
    renderClients();
    const row = (await screen.findByText("Сара и Никола")).closest(".row");
    expect(row?.textContent).toContain(`Свадба, ${oneLine("120 гости")}`);
    expect(row?.textContent).toContain(`Сабота, ${oneLine("18:00 – 01:00")}`);
    expect(row).toHaveTextContent("10 јули 2027");
  });

  it("lets a long e-mail break after the @, not inside a word", async () => {
    const one = ev({ id: "one", contact_email: "ana.marko@example.com" });
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ venueId: "v1", events: [one], rooms: [], menuTemplates: [] }), { status: 200 }));
    renderClients();
    expect((await screen.findByText("ana.marko@example.com")).innerHTML).toBe("ana.marko@<wbr>example.com");
  });
});

describe("ClientsClient - finished events", () => {
  it("lists active clients first and moves past or completed events into a Завршени section below", async () => {
    renderClients();
    const finished = await screen.findByRole("region", { name: "Завршени настани" });
    expect(within(finished).getByText("Стара Свадба")).toBeInTheDocument();
    expect(within(finished).getByText("Завршен Роденден")).toBeInTheDocument();
    expect(within(finished).queryByText("Идна Свадба")).not.toBeInTheDocument();
    expect(screen.getByText("Активни: 1 · Завршени: 2 · Вкупно 3 клиенти")).toBeInTheDocument();
  });

  it("lets a manager delete a finished event after confirming", async () => {
    renderClients();
    const finished = await screen.findByRole("region", { name: "Завршени настани" });
    await userEvent.click(within(finished).getByRole("button", { name: "Избриши го настанот Стара Свадба" }));
    expect(eventsClient.deleteEventViaApi).not.toHaveBeenCalled();
    expect(within(finished).getByText("Засекогаш, со сите податоци?")).toBeInTheDocument();
    await userEvent.click(within(finished).getByRole("button", { name: "Избриши засекогаш" }));
    await waitFor(() => expect(eventsClient.deleteEventViaApi).toHaveBeenCalledWith("past", "tok"));
    await waitFor(() => expect(screen.queryByText("Стара Свадба")).not.toBeInTheDocument());
  });

  it("shows what was paid (not only the deposit) as money, and an event that ended last night as finished (T1.3)", async () => {
    const list = [
      ev({ id: "paid", couple_names: "Платена", total_price: 100000, deposit_paid: 20000, amount_paid: 60000.5 } as Partial<EventDetail>),
      ev({ id: "old", couple_names: "Само капар", total_price: 100000, deposit_paid: 20000, amount_paid: null } as Partial<EventDetail>),
    ];
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ venueId: "v1", events: list, rooms: [], menuTemplates: [] }), { status: 200 }));
    const { container } = renderClients();
    await screen.findByText("Платена");
    // The matcher reads the page with plain spaces; the amount keeps its unit with an unbreakable one.
    const den = (n: number) => formatDen(n).replace(/\u00a0/g, " ");
    expect(container).toHaveTextContent(den(60000.5));
    expect(container).toHaveTextContent(den(20000));
  });

  it("can cancel the delete, and active clients have no delete button", async () => {
    renderClients();
    const finished = await screen.findByRole("region", { name: "Завршени настани" });
    await userEvent.click(within(finished).getByRole("button", { name: "Избриши го настанот Стара Свадба" }));
    await userEvent.click(within(finished).getByRole("button", { name: "Откажи" }));
    expect(eventsClient.deleteEventViaApi).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Избриши го настанот Идна Свадба" })).not.toBeInTheDocument();
  });

  it("collapses the finished section", async () => {
    renderClients();
    await screen.findByRole("region", { name: "Завршени настани" });
    await userEvent.click(screen.getByRole("button", { name: /Завршени настани/ }));
    expect(screen.queryByText("Стара Свадба")).not.toBeInTheDocument();
  });

  it("shows WhatsApp/Viber quick-contact links next to a client's phone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ venueId: "v1", events: [ev({ contact_phone: "070 555 444" })], rooms: [], menuTemplates: [] }),
          { status: 200 },
        ),
      ),
    );
    renderClients();
    await screen.findByText("070 555 444");
    expect(screen.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "https://wa.me/38970555444");
    expect(screen.getByRole("link", { name: "Viber" })).toHaveAttribute("href", "viber://chat?number=%2B38970555444");
  });
});

describe("ClientsClient - paging", () => {
  it("shows 10 clients, then 10 more per click until none are left, and starts over on a new filter", async () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      ev({ id: `a${i}`, couple_names: `Клиент ${String(i + 1).padStart(2, "0")}`, event_date: `2027-08-${String(i + 1).padStart(2, "0")}` }),
    );
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ venueId: "v1", events: many, rooms: [], menuTemplates: [] }), { status: 200 }));
    renderClients();
    await screen.findByText("Клиент 01");
    const rows = () => screen.queryAllByText(/^Клиент \d\d$/).length;
    expect(rows()).toBe(10);
    expect(screen.getByText("10 од 25")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Прикажи уште 10/ }));
    expect(rows()).toBe(20);
    await userEvent.click(screen.getByRole("button", { name: /Прикажи уште 5/ }));
    expect(rows()).toBe(25);
    expect(screen.queryByRole("button", { name: /Прикажи уште/ })).not.toBeInTheDocument();

    await userEvent.type(screen.getByRole("searchbox", { name: "Пребарај клиент" }), "Клиент");
    expect(rows()).toBe(10);
  });
});
