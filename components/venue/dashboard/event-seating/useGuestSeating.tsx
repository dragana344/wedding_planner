"use client";

import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { GuestRail } from "@/components/seating/GuestRail";
import { TableSeatsPanel } from "@/components/seating/TableSeatsPanel";
import { errorMessage } from "@/lib/venue/user-error";
import type { RoomSeating, SeatInput } from "@/lib/seating/types";
import type { SeatingActions } from "./types";

type SeatTable = RoomSeating["tables"][number];

/**
 * Seating guests: the seat lists of the selected table, the guest rail's
 * drag-and-drop, tapping a guest onto a table, the notice a refused save
 * leaves, and the key that remounts an open list after the server changed it.
 * The room's seating itself is the page's (event_seat_assignments is the one
 * source); this reads and replaces it through `seating` / `setSeating`.
 */
export function useGuestSeating({
  actions,
  eventId,
  roomId,
  seating,
  setSeating,
  selectedSeatTable,
  refreshHistory,
  seatingReadOnly,
  viewOnly,
}: {
  actions: SeatingActions;
  eventId: string;
  roomId: string;
  seating: RoomSeating | null;
  setSeating: Dispatch<SetStateAction<RoomSeating | null>>;
  selectedSeatTable: SeatTable | null;
  refreshHistory: () => Promise<void>;
  seatingReadOnly: boolean;
  viewOnly: boolean;
}) {
    // A refused save (e.g. another device saved first) reloads the list and says why.
  const [seatNotice, setSeatNotice] = useState<string | null>(null);
  const [seatVersion, setSeatVersion] = useState(0);
  // The guest rail's drag-and-drop (fix #2): the id of the guest currently
  // being dragged from the "Гости" list, or null. Cleared on any pointer
  // release, dropped on a seat or not — see the window listener below.
  const [draggingGuestId, setDraggingGuestId] = useState<string | null>(null);
  useEffect(() => {
    if (!draggingGuestId) return;
    const end = () => setDraggingGuestId(null);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [draggingGuestId]);

  /**
   * A guest rail chip dropped onto seat `seatNumber` of the selected table.
   * Already fully seated (held party_size reached) → moves their first
   * existing seat here; otherwise just assigns this seat on top of what they
   * already hold (a bigger party placed one seat at a time).
   */
  async function handleDropGuest(seatNumber: number) {
    const guestId = draggingGuestId;
    setDraggingGuestId(null);
    if (!guestId || !actions.moveSeat || !selectedSeatTable || !seating) return;
    const guest = seating.guests.find((g) => g.id === guestId);
    const existing = seating.seats.filter((s) => s.guestId === guestId);
    const from =
      guest && existing.length >= guest.partySize
        ? { elementId: existing[0].elementId, seatNumber: existing[0].seatNumber }
        : undefined;
    if (from && from.elementId === selectedSeatTable.elementId && from.seatNumber === seatNumber) return;
    setSeatNotice(null);
    try {
      setSeating(await actions.moveSeat(roomId, guestId, { elementId: selectedSeatTable.elementId, seatNumber }, from));
      // The open list keeps its own rows; remount it so the new guest shows.
      setSeatVersion((v) => v + 1);
      await refreshHistory();
    } catch (err) {
      if (actions.getRoomSeating) setSeating(await actions.getRoomSeating(eventId, roomId));
      setSeatVersion((v) => v + 1);
      setSeatNotice(errorMessage(err, "Не успеа преместувањето на гостинот."));
    }
  }

  async function saveSelectedSeats(seats: SeatInput[]) {
    if (!seating || !selectedSeatTable) return;
    const loaded = seating.seats
      .filter((s) => s.elementId === selectedSeatTable.elementId)
      .map((s) => ({ seatNumber: s.seatNumber, guestId: s.guestId, guestName: s.guestId ? null : s.guestName }));
    setSeatNotice(null);
    try {
      setSeating(await actions.saveTableSeats!(roomId, selectedSeatTable.elementId, seats, loaded));
      await refreshHistory();
    } catch (err) {
      if (actions.getRoomSeating) setSeating(await actions.getRoomSeating(eventId, roomId));
      setSeatVersion((v) => v + 1);
      setSeatNotice(errorMessage(err, "Не успеа зачувувањето на листата."));
    }
  }

  /** Phone guest list: put a guest in the next free seats of one table, as
   * many as they still need (or as many as are free). */
  async function seatGuestAtTable(guestId: string, elementId: string) {
    if (!seating || !actions.saveTableSeats) return;
    const guest = seating.guests.find((g) => g.id === guestId);
    const table = seating.tables.find((t) => t.elementId === elementId);
    if (!guest || !table) return;
    const loaded = seating.seats
      .filter((s) => s.elementId === elementId)
      .map((s) => ({ seatNumber: s.seatNumber, guestId: s.guestId, guestName: s.guestId ? null : s.guestName }));
    const taken = new Set(loaded.map((s) => s.seatNumber));
    const free = Array.from({ length: table.capacity }, (_, i) => i + 1).filter((n) => !taken.has(n));
    const count = Math.min(Math.max(guest.partySize - guest.seatsTaken, 1), free.length);
    if (count === 0) return;
    const added = free.slice(0, count).map((seatNumber) => ({ seatNumber, guestId, guestName: null }));
    setSeatNotice(null);
    try {
      setSeating(await actions.saveTableSeats(roomId, elementId, [...loaded, ...added], loaded));
      setSeatVersion((v) => v + 1);
      await refreshHistory();
    } catch (err) {
      if (actions.getRoomSeating) setSeating(await actions.getRoomSeating(eventId, roomId));
      setSeatVersion((v) => v + 1);
      setSeatNotice(errorMessage(err, "Не успеа доделувањето на маса."));
    }
  }

  /** Dragging a guest onto a seat is possible (a read-only list has no rail). */
  const canDrag = !!actions.moveSeat && !seatingReadOnly && !viewOnly;
  const readOnly = seatingReadOnly || viewOnly || !actions.saveTableSeats;

  /** The guest rail beside the selected table's seats. */
  const renderRail = (look: "venue" | "couple"): ReactNode =>
    seating ? (
      <GuestRail
        {...(look === "couple" ? { variant: "couple" as const } : {})}
        guests={seating.guests}
        draggingGuestId={draggingGuestId}
        onDragStart={setDraggingGuestId}
      />
    ) : null;

  /** The selected table's numbered seat list. "sheet" is the phone's bottom
   * sheet: no dragging there. `onClose` is the venue look's close button. */
  function renderPanel(variant: "venue" | "couple" | "sheet", onClose?: () => void): ReactNode {
    if (!selectedSeatTable || !seating) return null;
    const seats = seating.seats.filter((s) => s.elementId === selectedSeatTable.elementId);
    if (variant === "sheet") {
      return (
        <TableSeatsPanel
          key={`sheet:${selectedSeatTable.elementId}:${selectedSeatTable.capacity}:${seatVersion}`}
          variant="couple"
          table={selectedSeatTable}
          seats={seats}
          guests={seating.guests}
          readOnly={readOnly}
          onSave={saveSelectedSeats}
        />
      );
    }
    return (
      <TableSeatsPanel
        key={`${selectedSeatTable.elementId}:${selectedSeatTable.capacity}:${seatVersion}`}
        {...(variant === "couple" ? { variant: "couple" as const } : {})}
        table={selectedSeatTable}
        seats={seats}
        guests={seating.guests}
        readOnly={readOnly}
        draggingGuestId={draggingGuestId}
        onDropGuest={actions.moveSeat ? handleDropGuest : undefined}
        {...(onClose ? { onClose } : {})}
        onSave={saveSelectedSeats}
      />
    );
  }

  return { seatNotice, setSeatNotice, canDrag, readOnly, seatGuestAtTable, renderRail, renderPanel };
}
