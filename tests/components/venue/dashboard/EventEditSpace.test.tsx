import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { EventEditForm } from "@/components/venue/dashboard/EventEditForm";
import { ManagerElevationContext } from "@/components/venue/shell/ManagerElevationContext";
import * as eventsClient from "@/lib/venue/events-client";
import * as spaceClient from "@/lib/venue/space-client";
import * as showcase from "@/lib/venue/showcase";
import * as credentials from "@/lib/venue/credentials";
import * as customMenuClient from "@/lib/venue/custom-menu-client";
import * as reservations from "@/lib/venue/reservations";
import * as floorplan from "@/lib/venue/floorplan";
import * as roomsLib from "@/lib/venue/rooms";
import type { EventDetail } from "@/lib/venue/events";

// Decision 3 in the edit form: what holds the hall is shown before saving,
// and the save is refused (no "save anyway"). Decision 2: a mini event moved
// to another hall picks its tables there in the same save.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const manager = {
  managerName: "Марко",
  isOwner: false,
  token: "test-manager-token",
  elevate: async () => ({ ok: true as const }),
  deAuthorize: () => {},
  passwordResetNoticeAt: null,
  dismissPasswordResetNotice: async () => {},
};

const HALL_TAKEN = "Салата „Голема сала“ е зафатена од 18:00 до 02:00 (свадба).";
const rooms = [
  { id: "r1", venue_id: "v1", name: "Голема сала", width_cm: 1000, height_cm: 800 },
  { id: "r2", venue_id: "v1", name: "Мала сала", width_cm: 600, height_cm: 500 },
];

const event: EventDetail = {
  id: "e1",
  couple_names: "Ana & Marko",
  event_date: "2027-09-12",
  start_time: "19:00",
  end_time: "23:00",
  status: "confirmed",
  event_type: "wedding",
  guest_count_estimate: 150,
  seating_self_edit_enabled: null,
  seating_mode: "full",
  created_at: "2026-01-01T10:00:00Z",
  menus: [],
  room_ids: ["r1"],
  hasShowcasePhotos: false,
  seatedCount: 0,
  contact_email: null,
  contact_email_2: null,
  contact_phone: null,
  total_price: null,
  deposit_paid: null,
  unseenSections: [],
  menuNumbers: { latest: null, previous: null },
};

function renderForm(ev: EventDetail) {
  return render(
    <ManagerElevationContext.Provider value={manager}>
      <EventEditForm event={ev} venueId="v1" rooms={rooms} menuTemplates={[]} onClose={vi.fn()} onChanged={vi.fn()} />
    </ManagerElevationContext.Provider>,
  );
}

const save = () => fireEvent.click(screen.getByRole("button", { name: /зачувај промени/i }));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(showcase, "listShowcasePhotos").mockResolvedValue([]);
  vi.spyOn(credentials, "getEventUsername").mockResolvedValue("ana-marko");
  vi.spyOn(customMenuClient, "fetchCustomMenuEnabled").mockResolvedValue(true);
});

describe("EventEditForm: one space rule (0186)", () => {
  it("a new date that clashes: says what holds the hall, and the save is refused", async () => {
    const check = vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(HALL_TAKEN);
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    renderForm(event);
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2027-09-13" } });

    expect(await screen.findByTestId("space-conflict")).toHaveTextContent(HALL_TAKEN);
    expect(check).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "full", room_ids: ["r1"], date: "2027-09-13", start_time: "19:00", end_time: "23:00", exclude_event_id: "e1" }),
      expect.anything(),
    );
    save();
    // The message moves from the hint to the form's error, once.
    await waitFor(() => expect(screen.queryByTestId("space-conflict")).not.toBeInTheDocument());
    expect(screen.getByText(HALL_TAKEN)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it("only date, hours, halls or a reopened status are checked: an event already sharing its hall stays editable", async () => {
    const check = vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(HALL_TAKEN);
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    renderForm(event);
    fireEvent.change(screen.getByDisplayValue("150"), { target: { value: "180" } });
    save();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(check).not.toHaveBeenCalled();
    expect(screen.queryByTestId("space-conflict")).not.toBeInTheDocument();
  });

  it("reopening a cancelled event is checked like a new booking", async () => {
    const check = vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(HALL_TAKEN);
    renderForm({ ...event, status: "cancelled" });
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "confirmed" } });
    expect(await screen.findByTestId("space-conflict")).toHaveTextContent(HALL_TAKEN);
    expect(check).toHaveBeenCalled();
  });

  it("the database's refusal on save (booked by someone else meanwhile) is shown as is", async () => {
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    vi.spyOn(eventsClient, "updateEventViaApi").mockRejectedValue(new Error(HALL_TAKEN));
    renderForm(event);
    fireEvent.change(document.getElementById("edit-start-time")!, { target: { value: "20:00" } });
    save();
    expect(await screen.findByText(HALL_TAKEN)).toBeInTheDocument();
  });

  describe("a mini event moved to another hall (decision 2)", () => {
    const mini: EventDetail = { ...event, seating_mode: "mini", room_ids: ["r1"] };

    function mockNewHall(taken: string[] = []) {
      vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue({
        id: "res1", venue_id: "v1", room_id: "r1", guest_name: "x", phone: "", email: null, date: "2027-09-12",
        start_time: "19:00", end_time: "23:00", party_size: 10, status: "reserved", event_type: null, note: null,
        server_name: null, event_id: "e1", table_ids: ["old1"],
      });
      const table = (id: string, at: string) => ({
        id, room_id: "r2", element_type: "table" as const, table_type_id: "tt", x_cm: 0, y_cm: 0, width_cm: 100,
        length_cm: 100, rotation_deg: 0, label: null, created_at: at,
      });
      vi.spyOn(floorplan, "listRoomLayoutElements").mockResolvedValue([table("n1", "2026-01-01T00:00:00Z"), table("n2", "2026-01-02T00:00:00Z")]);
      vi.spyOn(roomsLib, "listTableTypes").mockResolvedValue([
        { id: "tt", room_id: "r2", name: "Round", shape: "round", seats: 6, width_cm: 100, length_cm: 100, quantity: 2 },
      ]);
      return vi.spyOn(reservations, "findConflictingTables").mockResolvedValue(taken);
    }

    it("asks for tables in the new hall, and saves them with the move", async () => {
      vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
      mockNewHall(["n2"]);
      const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
      renderForm(mini);

      fireEvent.click(screen.getByLabelText("Мала сала"));
      // One hall only: picking another one moves it.
      expect(screen.getByLabelText("Голема сала")).not.toBeChecked();
      expect(screen.getByLabelText("Мала сала")).toBeChecked();

      expect(await screen.findByRole("button", { name: /Маса 2 · 6 места · зафатена/ })).toBeDisabled();
      save();
      expect(await screen.findByText("Изберете маси во новата сала.")).toBeInTheDocument();
      expect(update).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: /Маса 1 · 6 места/ }));
      save();
      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(update.mock.calls[0][1]).toMatchObject({ room_ids: ["r2"], table_ids: ["n1"] });
    });

    it("its tables taken at the new hours: the database's tables message is shown", async () => {
      vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue("Масите 3, 4 се зафатени во тоа време.");
      renderForm(mini);
      fireEvent.change(document.getElementById("edit-start-time")!, { target: { value: "21:00" } });
      expect(await screen.findByTestId("space-conflict")).toHaveTextContent("Масите 3, 4 се зафатени во тоа време.");
    });
  });
});

describe("EventEditForm: an event has an end time (0191)", () => {
  const noEnd: EventDetail = { ...event, end_time: null };

  it("an older event without an end time asks for one, and stays editable for anything else", async () => {
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    renderForm(noEnd);
    expect(screen.getByTestId("end-time-missing")).toHaveTextContent(
      "Додадете крај на настанот за салата да биде правилно зафатена.",
    );
    fireEvent.change(screen.getByDisplayValue("150"), { target: { value: "180" } });
    save();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1]).toMatchObject({ guest_count_estimate: 180, end_time: null });
  });

  it("an event with an end time shows no notice", () => {
    renderForm(event);
    expect(screen.queryByTestId("end-time-missing")).not.toBeInTheDocument();
  });

  it("a new date, new hours or another hall without an end time: refused before anything is sent", async () => {
    const check = vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    renderForm(noEnd);
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2027-09-13" } });
    save();
    expect(await screen.findByText("Внесете крај на настанот.")).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    // With the end added the same save goes through.
    fireEvent.change(document.getElementById("edit-end-time")!, { target: { value: "23:30" } });
    save();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1]).toMatchObject({ event_date: "2027-09-13", start_time: "19:00", end_time: "23:30" });
    expect(check).toHaveBeenCalled();
  });

  it("clearing the end or the start time of an event is refused", async () => {
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    renderForm(event);
    fireEvent.change(document.getElementById("edit-end-time")!, { target: { value: "" } });
    save();
    expect(await screen.findByText("Внесете крај на настанот.")).toBeInTheDocument();
    fireEvent.change(document.getElementById("edit-end-time")!, { target: { value: "23:00" } });
    fireEvent.change(document.getElementById("edit-start-time")!, { target: { value: "" } });
    save();
    expect(await screen.findByText("Внесете почеток на настанот.")).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it("an end at or before the start says it ends the next day", () => {
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    renderForm(event);
    expect(screen.queryByTestId("ends-next-day")).not.toBeInTheDocument();
    fireEvent.change(document.getElementById("edit-end-time")!, { target: { value: "02:00" } });
    expect(screen.getByTestId("ends-next-day")).toHaveTextContent("завршува следниот ден");
  });
});
