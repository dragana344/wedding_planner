import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ReservationsClient } from "@/components/venue/dashboard/ReservationsClient";
import * as floorplan from "@/lib/venue/floorplan";
import * as rooms from "@/lib/venue/rooms";
import * as reservations from "@/lib/venue/reservations";
import * as reservationsClient from "@/lib/venue/reservations-client";
import type { Reservation } from "@/lib/venue/reservations";

// Decision 6: plain staff (no manager login) name themselves for every
// reservation change; the name is remembered on the device.

vi.mock("@/components/venue/shell/ManagerElevationContext", () => ({
  useManagerElevation: () => ({ managerName: null, isOwner: false, token: null }),
  reportElevationRejected: vi.fn(),
}));

const room = { id: "r1", venue_id: "v1", name: "Hall", width_cm: 2000, height_cm: 1500, tableTypeCount: 1, seatTotal: 8 };
const base: Reservation = {
  id: "res1", venue_id: "v1", room_id: "r1", guest_name: "Ana Ivanova", phone: "070111222", email: null,
  date: "2099-11-01", start_time: "19:00", end_time: "22:00", party_size: 4, status: "reserved",
  event_type: null, note: null, server_name: "Ивана", event_id: null, table_ids: ["t1"],
};
const counts = { total: 1, reserved: 1, seated: 0 };

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  vi.spyOn(floorplan, "listFixedElements").mockResolvedValue([]);
  vi.spyOn(floorplan, "listRoomLayoutElements").mockResolvedValue([]);
  vi.spyOn(rooms, "listTableTypes").mockResolvedValue([]);
  vi.spyOn(reservations, "getTableAvailability").mockResolvedValue({ reserved: [] });
  vi.spyOn(reservations, "listReservationsForRoom").mockResolvedValue([]);
});

describe("Резервации: the staff member's name (decision 6)", () => {
  it("asks for the name on the first tap, sends it, and then says 'Како: …' without asking again", async () => {
    vi.spyOn(reservations, "listReservationsForDate").mockResolvedValue([base]);
    const statusSpy = vi.spyOn(reservationsClient, "setReservationStatusViaApi").mockResolvedValue();
    render(<ReservationsClient venueId="v1" initialCounts={counts} rooms={[room]} />);

    expect(screen.getByRole("button", { name: "Внесете го вашето име" })).toBeInTheDocument();
    fireEvent.click((await screen.findAllByRole("button", { name: "Зафатена" }))[0]);
    const field = await screen.findByLabelText(/Вашето име/);
    expect(statusSpy).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "Марко" } });
    fireEvent.click(screen.getByRole("button", { name: "Продолжи" }));
    await waitFor(() => expect(statusSpy).toHaveBeenCalledWith("res1", "seated", null, "Марко"));
    expect(screen.getByText(/Како:/)).toHaveTextContent("Како: Марко (промени)");

    fireEvent.click((await screen.findAllByRole("button", { name: "Слободна" }))[0]);
    await waitFor(() => expect(statusSpy).toHaveBeenCalledWith("res1", "completed", null, "Марко"));
    expect(screen.queryByLabelText(/Вашето име/)).toBeNull();
  });

  it("the name window is small and starts with its main button, like the other windows", async () => {
    vi.spyOn(reservations, "listReservationsForDate").mockResolvedValue([base]);
    render(<ReservationsClient venueId="v1" initialCounts={counts} rooms={[room]} />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Зафатена" }))[0]);
    const panel = (await screen.findByLabelText(/Вашето име/)).closest(".modal-panel") as HTMLElement;
    expect(panel).toHaveClass("small");
    expect([...panel.querySelectorAll("form button")].map((b) => b.textContent)).toEqual(["Продолжи", "Откажи"]);
  });

  it("uses the remembered name straight away; (промени) changes it for the next action", async () => {
    window.localStorage.setItem("venue.staffName", "Ана");
    vi.spyOn(reservations, "listReservationsForDate").mockResolvedValue([base]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const statusSpy = vi.spyOn(reservationsClient, "setReservationStatusViaApi").mockResolvedValue();
    render(<ReservationsClient venueId="v1" initialCounts={counts} rooms={[room]} />);

    expect(await screen.findByText("Ана")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "(промени)" }));
    const field = await screen.findByLabelText(/Вашето име/);
    expect(field).toHaveValue("Ана");
    fireEvent.change(field, { target: { value: "Сара" } });
    fireEvent.click(screen.getByRole("button", { name: "Продолжи" }));
    expect(window.localStorage.getItem("venue.staffName")).toBe("Сара");

    fireEvent.click((await screen.findAllByRole("button", { name: "Откажи" }))[0]);
    await waitFor(() => expect(statusSpy).toHaveBeenCalledWith("res1", "cancelled", null, "Сара"));
  });

  it("restore and hard delete carry the name too; a cancelled name dialog sends nothing", async () => {
    const cancelled = { ...base, status: "cancelled" as const };
    vi.spyOn(reservations, "listReservationsForDate").mockResolvedValue([cancelled]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const statusSpy = vi.spyOn(reservationsClient, "setReservationStatusViaApi").mockResolvedValue();
    const deleteSpy = vi.spyOn(reservationsClient, "deleteReservationViaApi").mockResolvedValue();
    render(<ReservationsClient venueId="v1" initialCounts={{ total: 0, reserved: 0, seated: 0 }} rooms={[room]} />);

    fireEvent.click(await screen.findByRole("button", { name: /Откажани \/ завршени/ }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Врати" }))[0]);
    await screen.findByLabelText(/Вашето име/);
    fireEvent.click(screen.getAllByRole("button", { name: "Откажи" }).at(-1)!);
    expect(statusSpy).not.toHaveBeenCalled();

    window.localStorage.setItem("venue.staffName", "Марко");
    window.dispatchEvent(new Event("venue-staff-name"));
    fireEvent.click((await screen.findAllByRole("button", { name: "Избриши засекогаш" }))[0]);
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith("res1", null, "Марко"));
  });
});
