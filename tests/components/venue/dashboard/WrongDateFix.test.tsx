import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { EventDetail } from "@/lib/venue/events";

const update = vi.hoisted(() => vi.fn());
vi.mock("@/lib/venue/events-client", () => ({ updateEventViaApi: update }));

import { WrongDateFix, mayFixDate } from "@/components/venue/dashboard/WrongDateFix";

const event = {
  id: "e1", couple_names: "Ана и Марко", event_date: "2026-05-12", start_time: "18:00:00", end_time: "02:00:00", status: "confirmed",
  event_type: "wedding", event_type_label: null, guest_count_estimate: 150, room_ids: ["r1"], seating_self_edit_enabled: true,
  created_at: "2026-12-19T10:00:00Z", seatedCount: 0, deposit_paid: null, amount_paid: null,
} as unknown as EventDetail;

beforeEach(() => {
  update.mockReset();
});

describe("fixing a wrongly typed past date (T1.3)", () => {
  it("is offered only in the first 24 hours, with nothing paid and nobody seated", () => {
    const now = new Date("2026-12-19T20:00:00Z").getTime();
    expect(mayFixDate(event, now)).toBe(true);
    expect(mayFixDate(event, now + 24 * 3600_000)).toBe(false);
    expect(mayFixDate({ ...event, seatedCount: 1 }, now)).toBe(false);
    expect(mayFixDate({ ...event, deposit_paid: 100 }, now)).toBe(false);
    expect(mayFixDate({ ...event, amount_paid: 100 }, now)).toBe(false);
  });

  it("sends the new date and keeps everything else", async () => {
    update.mockResolvedValue(undefined);
    const onChanged = vi.fn();
    const onClose = vi.fn();
    render(<WrongDateFix event={event} managerToken="tok" onChanged={onChanged} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("Нов датум"), { target: { value: "2099-05-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Поправи датум" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onChanged).toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      "e1",
      expect.objectContaining({ event_date: "2099-05-12", couple_names: "Ана и Марко", start_time: "18:00", end_time: "02:00", room_ids: ["r1"], added_menu_ids: [], removed_menu_ids: [] }),
      "tok",
    );
  });

  it("shows the server's answer and stays open when it is refused", async () => {
    update.mockRejectedValue(new Error("Настанот заврши и повеќе не може да се менува."));
    const onClose = vi.fn();
    render(<WrongDateFix event={event} managerToken="tok" onChanged={vi.fn()} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("Нов датум"), { target: { value: "2099-05-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Поправи датум" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Настанот заврши и повеќе не може да се менува.");
    expect(onClose).not.toHaveBeenCalled();
  });
});
