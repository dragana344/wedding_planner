import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const elevation = vi.hoisted(() => ({ token: null as string | null }));
vi.mock("@/components/venue/shell/ManagerElevationContext", () => ({
  useManagerElevation: () => ({ token: elevation.token, managerName: elevation.token ? "Марко" : null, isOwner: false }),
  reportElevationRejected: vi.fn(),
}));
vi.mock("@/components/venue/shell/ManagerNote", () => ({ ManagerNote: ({ children }: { children: React.ReactNode }) => <p>{children}</p> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { VenueOwnTickets } from "@/components/support/VenueOwnTickets";

const ticket = {
  id: "t1", venueId: "v1", eventId: null, submittedBy: "venue", name: "Марко", problem: "Доцни уплата", description: "Опис", status: "in_progress",
  routedTo: "admin", requesterUnread: false, lastMessageAt: "2028-01-01T10:00:00Z", resolvedAt: null, createdAt: "2028-01-01T10:00:00Z",
};
const fetchMock = vi.fn();

beforeEach(() => {
  elevation.token = null;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("VenueOwnTickets (T1.3)", () => {
  it("plain staff can write a ticket but get a note instead of the earlier ones", async () => {
    render(<VenueOwnTickets openTickets={null} />);
    expect(screen.getByText("Испратените барања и одговорите ги гледа само менаџер.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, ticket }) });
    fireEvent.change(screen.getByLabelText(/^Име/), { target: { value: "Ана" } });
    fireEvent.change(screen.getByLabelText(/Проблем/), { target: { value: "Нов" } });
    fireEvent.change(screen.getByLabelText(/Опис/), { target: { value: "Опис" } });
    fireEvent.click(screen.getByRole("button", { name: "Испрати барање" }));
    expect(await screen.findByText("Барањето е испратено.")).toBeInTheDocument();
    expect(screen.queryByText("Доцни уплата")).not.toBeInTheDocument();
  });

  it("a manager loads them with the manager token, and the thread sends it too", async () => {
    elevation.token = "tok-1";
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ tickets: [ticket] }) });
    render(<VenueOwnTickets openTickets={null} />);
    expect(await screen.findByText("Доцни уплата")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/venue/support", { headers: { "x-venue-manager-token": "tok-1" } });

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ticket, messages: [] }) });
    fireEvent.click(screen.getByRole("button", { name: "Отвори разговор: Доцни уплата" }));
    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith("/api/venue/support/t1", { headers: { "x-venue-manager-token": "tok-1" } }));
  });

  it("a venue with no manager login reads its tickets as before", () => {
    render(<VenueOwnTickets openTickets={[ticket as never]} />);
    expect(screen.getByText("Доцни уплата")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
