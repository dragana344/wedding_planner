import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MiniEventTablesTab } from "@/components/venue/dashboard/MiniEventTablesTab";
import * as floorplan from "@/lib/venue/floorplan";
import * as rooms from "@/lib/venue/rooms";
import * as reservations from "@/lib/venue/reservations";
import * as venueProfile from "@/lib/venue/venue-profile";
import * as reservationsClient from "@/lib/venue/reservations-client";

// Decision 6: plain staff by default; a test switches to a manager login.
const elevation = vi.hoisted(() => ({ managerName: null as string | null, isOwner: false, token: null as string | null }));
vi.mock("@/components/venue/shell/ManagerElevationContext", () => ({ useManagerElevation: () => elevation }));
import type { Reservation } from "@/lib/venue/reservations";

const room = { id: "r1", venue_id: "v1", name: "Hall", width_cm: 2000, height_cm: 1500 };
const table: Reservation["table_ids"] = ["t1"];

const reservation: Reservation = {
  id: "res1",
  venue_id: "v1",
  room_id: "r1",
  guest_name: "Iva's Birthday",
  phone: "070111222",
  email: null,
  date: "2026-12-01",
  start_time: "18:00",
  end_time: null,
  party_size: 10,
  status: "reserved",
  event_type: null,
  note: null,
  server_name: null,
  event_id: "e1",
  table_ids: table,
};

function mockAll() {
  vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue(reservation);
  vi.spyOn(rooms, "getRoomById").mockResolvedValue(room as never);
  vi.spyOn(floorplan, "listFixedElements").mockResolvedValue([]);
  vi.spyOn(floorplan, "listRoomLayoutElements").mockResolvedValue([
    {
      id: "t1",
      room_id: "r1",
      element_type: "table",
      table_type_id: "tt1",
      x_cm: 100,
      y_cm: 100,
      width_cm: 150,
      length_cm: 150,
      rotation_deg: 0,
      label: null,
      created_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "t2",
      room_id: "r1",
      element_type: "table",
      table_type_id: "tt1",
      x_cm: 400,
      y_cm: 100,
      width_cm: 150,
      length_cm: 150,
      rotation_deg: 0,
      label: null,
      created_at: "2026-01-01T00:00:01Z",
    },
  ]);
  vi.spyOn(rooms, "listTableTypes").mockResolvedValue([
    { id: "tt1", room_id: "r1", name: "Round-8", shape: "round", seats: 8, width_cm: 150, length_cm: 150, quantity: 5 },
  ]);
  vi.spyOn(reservations, "getTableAvailability").mockResolvedValue({ reserved: [] });
  vi.spyOn(venueProfile, "getVenueLogoUrl").mockResolvedValue(null);
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  elevation.managerName = null;
  elevation.token = null;
});

describe("MiniEventTablesTab (Project B §3)", () => {
  it("loads the linked reservation's room and shows its current tables, pre-selected", async () => {
    mockAll();
    render(<MiniEventTablesTab eventId="e1" />);

    expect(await screen.findByTestId("floor-plan-element-t1")).toBeInTheDocument();
    expect(screen.getByText("1 маса · 8 седишта")).toBeInTheDocument();
  });

  it("draws the whole hall inside the window: a 20 m hall is wider than it at full size", async () => {
    mockAll();
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(560);
    render(<MiniEventTablesTab eventId="e1" />);
    const plan = () => screen.getByTestId("floor-plan-element-t1").closest("svg")!;
    await screen.findByTestId("floor-plan-element-t1");
    await waitFor(() => expect(Number(plan().getAttribute("width"))).toBeLessThanOrEqual(560));
    expect(Number(plan().getAttribute("width"))).toBeGreaterThan(400);
    width.mockRestore();
  });

  it("after the event the tables are shown but can't be changed (T1.3)", async () => {
    mockAll();
    const updateSpy = vi.spyOn(reservationsClient, "setReservationTablesViaApi");
    render(<MiniEventTablesTab eventId="e1" ended />);
    await screen.findByTestId("floor-plan-element-t1");
    expect(screen.getByText("Настанот заврши, масите повеќе не се менуваат.")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t2"));
    fireEvent.pointerUp(window);
    expect(screen.getByText("1 маса · 8 седишта")).toBeInTheDocument();
    const save = screen.queryByRole("button", { name: "Зачувај маси" });
    if (save) expect(save).toBeDisabled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("adding a table updates the count, and saving sends every selected table with the remembered staff name", async () => {
    mockAll();
    window.localStorage.setItem("venue.staffName", "Марко");
    const updateSpy = vi.spyOn(reservationsClient, "setReservationTablesViaApi").mockResolvedValue({ ...reservation, table_ids: ["t1", "t2"] });
    render(<MiniEventTablesTab eventId="e1" />);

    await screen.findByTestId("floor-plan-element-t1");
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t2"));
    fireEvent.pointerUp(window);
    expect(screen.getByText("2 маси · 16 седишта")).toBeInTheDocument();

    expect(screen.getByText("Марко")).toBeInTheDocument(); // "Како: Марко (промени)"
    fireEvent.click(screen.getByRole("button", { name: "Зачувај маси" }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith("res1", ["t1", "t2"], null, "Марко"));
    expect(await screen.findByText("Зачувано.")).toBeInTheDocument();
  });

  it("asks a staff member's name first when the device has none, then saves with it and remembers it", async () => {
    mockAll();
    const updateSpy = vi.spyOn(reservationsClient, "setReservationTablesViaApi").mockResolvedValue(reservation);
    render(<MiniEventTablesTab eventId="e1" />);
    await screen.findByTestId("floor-plan-element-t1");

    fireEvent.click(screen.getByRole("button", { name: "Зачувај маси" }));
    const field = await screen.findByLabelText(/Вашето име/);
    fireEvent.click(screen.getByRole("button", { name: "Продолжи" }));
    expect(await screen.findByText("Внесете го вашето име.")).toBeInTheDocument();
    expect(updateSpy).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "  Ана   Петрова " } });
    fireEvent.click(screen.getByRole("button", { name: "Продолжи" }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith("res1", ["t1"], null, "Ана Петрова"));
    expect(window.localStorage.getItem("venue.staffName")).toBe("Ана Петрова");
  });

  it("under a manager login sends no staff name and shows no name line", async () => {
    mockAll();
    elevation.managerName = "Мена";
    elevation.token = "tok";
    const updateSpy = vi.spyOn(reservationsClient, "setReservationTablesViaApi").mockResolvedValue(reservation);
    render(<MiniEventTablesTab eventId="e1" />);
    await screen.findByTestId("floor-plan-element-t1");
    expect(screen.queryByText(/Како:/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Зачувај маси" }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith("res1", ["t1"], "tok", null));
  });

  it("shows the save error when the server refuses (e.g. a conflicting table)", async () => {
    mockAll();
    window.localStorage.setItem("venue.staffName", "Марко");
    vi.spyOn(reservationsClient, "setReservationTablesViaApi").mockRejectedValue(new Error("Една или повеќе од избраните маси се веќе резервирани за тоа време."));
    render(<MiniEventTablesTab eventId="e1" />);

    await screen.findByTestId("floor-plan-element-t1");
    fireEvent.click(screen.getByRole("button", { name: "Зачувај маси" }));
    expect(await screen.findByText(/веќе резервирани/i)).toBeInTheDocument();
  });
});
