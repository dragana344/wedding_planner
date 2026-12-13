import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ManagerElevationContext } from "@/components/venue/shell/ManagerElevationContext";
import { VenueCoupleTickets } from "@/components/support/VenueCoupleTickets";

// Decision 7 (0206): "Пораки од парови" on the venue's Поддршка page.

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

const mockFetch = vi.fn();
beforeEach(() => {
  mockFetch.mockReset();
  refresh.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

const elevation = (managerName: string | null) => ({
  managerName,
  isOwner: false,
  token: managerName ? "manager-token" : null,
  elevate: async () => ({ ok: true as const }),
  deAuthorize: () => {},
  passwordResetNoticeAt: null,
  dismissPasswordResetNotice: async () => {},
});

const ticket = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  eventId: "e1",
  coupleNames: "Ана и Петар",
  eventDate: "2028-06-01",
  name: "Ана",
  problem: "Паркинг",
  description: "Има ли паркинг за гостите?",
  status: "new",
  routing: "venue",
  forwardedAt: null,
  forwardedBy: null,
  venueUnread: true,
  lastMessageAt: "2028-01-02T10:00:00Z",
  createdAt: "2028-01-02T10:00:00Z",
  ...over,
});

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

function renderAs(managerName: string | null, unreadCount = 0) {
  return render(
    <ManagerElevationContext.Provider value={elevation(managerName)}>
      <VenueCoupleTickets unreadCount={unreadCount} />
    </ManagerElevationContext.Provider>,
  );
}

describe("VenueCoupleTickets", () => {
  it("plain staff see only how many are new, never the tickets, and nothing is fetched", () => {
    renderAs(null, 2);
    expect(screen.getByText("2 нови")).toBeInTheDocument();
    expect(screen.getByText(/Пораките од парови ги гледа менаџер/)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("a manager loads the list with the elevation token, opens a thread (clearing its marker) and answers", async () => {
    mockFetch.mockResolvedValueOnce(ok({ tickets: [ticket()] }));
    renderAs("Горан", 1);
    expect(await screen.findByText("Паркинг")).toBeInTheDocument();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("/api/venue/support/couples");
    expect(init.headers["x-venue-manager-token"]).toBe("manager-token");
    const [row] = screen.getAllByRole("row").slice(1);
    expect(within(row).getByText("Ана и Петар")).toBeInTheDocument();
    expect(within(row).getByText("Нова порака")).toBeInTheDocument();

    mockFetch.mockResolvedValueOnce(
      ok({
        ticket: ticket({ venueUnread: false }),
        messages: [{ id: "m1", author: "admin", authorName: null, body: "Поздрав од тимот.", createdAt: "2028-01-02T11:00:00Z" }],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Отвори разговор: Паркинг" }));
    expect(await screen.findByText("Има ли паркинг за гостите?")).toBeInTheDocument();
    expect(screen.getByText("Администратор")).toBeInTheDocument();
    expect(screen.queryByText("Нова порака")).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();

    mockFetch.mockResolvedValueOnce(
      ok({
        ok: true,
        ticket: ticket({ venueUnread: false, status: "in_progress" }),
        message: { id: "m2", author: "venue", authorName: "Горан", body: "Има, зад салата.", createdAt: "2028-01-02T12:00:00Z" },
      }),
    );
    fireEvent.change(screen.getByLabelText("Ваш одговор"), { target: { value: "Има, зад салата." } });
    fireEvent.click(screen.getByRole("button", { name: "Испрати" }));
    expect(await screen.findByText("Локалот · Горан")).toBeInTheDocument();
    const [replyUrl, replyInit] = mockFetch.mock.calls[2];
    expect(replyUrl).toBe("/api/venue/support/couples/t1");
    expect(replyInit.method).toBe("POST");
    expect(JSON.parse(replyInit.body)).toEqual({ body: "Има, зад салата." });
  });

  it("forwards to the admin only after the confirm, then keeps the thread open for answers", async () => {
    mockFetch.mockResolvedValueOnce(ok({ tickets: [ticket({ venueUnread: false })] }));
    renderAs("Горан");
    await screen.findByText("Паркинг");
    mockFetch.mockResolvedValueOnce(ok({ ticket: ticket({ venueUnread: false }), messages: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Отвори разговор: Паркинг" }));
    const forward = await screen.findByRole("button", { name: "Препрати до администраторот" });

    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    fireEvent.click(forward);
    expect(confirm).toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    confirm.mockReturnValueOnce(true);
    mockFetch.mockResolvedValueOnce(
      ok({ ok: true, ticket: ticket({ venueUnread: false, routing: "forwarded", forwardedAt: "2028-01-03T10:00:00Z", forwardedBy: "Горан" }) }),
    );
    fireEvent.click(forward);
    await waitFor(() => expect(screen.getByText(/Препратено до администраторот \(Горан, 03\.01\.2028\)/)).toBeInTheDocument());
    expect(mockFetch.mock.calls[2][0]).toBe("/api/venue/support/couples/t1/forward");
    // Forwarded: the admin decides the status, the venue can still answer.
    expect(screen.queryByRole("button", { name: "Препрати до администраторот" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Означи како решено" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Ваш одговор")).toBeInTheDocument();
    confirm.mockRestore();
  });

  it("closes a ticket that is still with the venue", async () => {
    mockFetch.mockResolvedValueOnce(ok({ tickets: [ticket({ venueUnread: false, status: "in_progress" })] }));
    renderAs("Горан");
    await screen.findByText("Паркинг");
    mockFetch.mockResolvedValueOnce(ok({ ticket: ticket({ venueUnread: false, status: "in_progress" }), messages: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Отвори разговор: Паркинг" }));
    mockFetch.mockResolvedValueOnce(ok({ ok: true, ticket: ticket({ venueUnread: false, status: "done" }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Означи како решено" }));
    expect(await screen.findByRole("button", { name: "Отвори повторно" })).toBeInTheDocument();
    const [url, init] = mockFetch.mock.calls[2];
    expect(url).toBe("/api/venue/support/couples/t1/status");
    expect(JSON.parse(init.body)).toEqual({ status: "done" });
  });

  it("shows the server's refusal", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: "Пораките не можеа да се вчитаат." }) });
    renderAs("Горан");
    expect(await screen.findByRole("alert")).toHaveTextContent("Пораките не можеа да се вчитаат.");
  });
});
