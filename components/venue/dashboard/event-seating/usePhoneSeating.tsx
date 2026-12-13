"use client";

import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { SeatingGuestList } from "@/components/seating/SeatingGuestList";
import { tableTitle, type RoomSeating } from "@/lib/seating/types";

type SeatTable = RoomSeating["tables"][number];

/**
 * The couple look on a phone: whether the screen is a phone, the bottom sheet
 * with a table's seats, the guest list view and the sheet that picks a table
 * for one guest. The venue look never reads the media query.
 *
 * A sheet stays "open" even while the screen is wide (the sheets only draw on
 * a phone), and the page scroll stays locked while one is open.
 */
export function usePhoneSeating({
  look,
  setShowAllTables,
}: {
  look: "venue" | "couple";
  /** A phone starts on the table list, not the plan. */
  setShowAllTables: Dispatch<SetStateAction<boolean>>;
}) {
  // Couple look on a phone: the table list is the starting view and a picked
  // table's seats open in a bottom sheet (no dragging on a small screen).
  const [isPhone, setIsPhone] = useState(false);
  const [seatSheetOpen, setSeatSheetOpen] = useState(false);
  const [showGuestList, setShowGuestList] = useState(false);
  /** The guest whose table is being picked in the phone sheet. */
  const [guestPickId, setGuestPickId] = useState<string | null>(null);
  const anySheetOpen = seatSheetOpen || guestPickId !== null;
  useEffect(() => {
    if (look !== "couple") return;
    const mq = window.matchMedia("(max-width: 900px)");
    const sync = () => setIsPhone(mq.matches);
    sync();
    if (mq.matches) setShowAllTables(true);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look]);
  useEffect(() => {
    if (!anySheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setSeatSheetOpen(false);
      setGuestPickId(null);
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [anySheetOpen]);

  /** A tapped table opens its seats in the sheet: on a phone, and only a table that has a seat list. */
  const openSeatSheet = (id: string | null, seating: RoomSeating | null) => {
    if (!isPhone || !id || !seating?.tables.some((t) => t.elementId === id)) return;
    setSeatSheetOpen(true);
  };

  /** The phone's Гости view: every guest, tap one to pick a table. */
  const renderGuestList = (seating: RoomSeating, readOnly: boolean): ReactNode => (
    <SeatingGuestList seating={seating} readOnly={readOnly} onPick={(id) => setGuestPickId(id)} />
  );

  /** The two sheets, drawn after the page body. `renderPanel` makes the seat
   * list of the selected table; `onSeatGuest` seats a guest at a picked table. */
  function renderSheets({
    seating,
    selectedSeatTable,
    renderPanel,
    onSeatGuest,
  }: {
    seating: RoomSeating | null;
    selectedSeatTable: SeatTable | null;
    renderPanel: () => ReactNode;
    onSeatGuest: (guestId: string, elementId: string) => Promise<void>;
  }): ReactNode {
    return (
      <>
            {isPhone && seatSheetOpen && selectedSeatTable && seating ? (
              <>
                <div className="cs-sheet-scrim" onClick={() => setSeatSheetOpen(false)} aria-hidden />
                <div className="cs-sheet" role="dialog" aria-modal="true" aria-label={`Седишта — ${tableTitle(selectedSeatTable)}`}>
                  <div className="cs-sheet-bar">
                    <span className="cs-sheet-handle" aria-hidden />
                    <button type="button" className="cs-btn cs-btn-primary" onClick={() => setSeatSheetOpen(false)}>
                      Готово
                    </button>
                  </div>
                  <p className="cs-sheet-hint">Допрете слободно седиште и изберете гостин од листата.</p>
                  {renderPanel()}
                </div>
              </>
            ) : null}
            {isPhone && guestPickId && seating
              ? (() => {
                  const guest = seating.guests.find((g) => g.id === guestPickId);
                  if (!guest) return null;
                  const needs = Math.max(guest.partySize - guest.seatsTaken, 0);
                  const tables = [...seating.tables]
                    .map((t) => ({ t, free: t.capacity - seating.seats.filter((s) => s.elementId === t.elementId).length }))
                    .sort((a, b) => tableTitle(a.t).localeCompare(tableTitle(b.t), "mk", { numeric: true }));
                  const close = () => setGuestPickId(null);
                  return (
                    <>
                      <div className="cs-sheet-scrim" onClick={close} aria-hidden />
                      <div className="cs-sheet" role="dialog" aria-modal="true" aria-label={`Маса за ${guest.fullName}`}>
                        <div className="cs-sheet-bar">
                          <span className="cs-sheet-handle" aria-hidden />
                          <button type="button" className="cs-btn" onClick={close}>
                            Затвори
                          </button>
                        </div>
                        <h3 className="cs-seats-title">{guest.fullName}</h3>
                        <p className="cs-sheet-hint">
                          {needs > 0
                            ? `Треба уште ${needs} ${needs === 1 ? "место" : "места"}. Изберете маса — гостинот оди на првите слободни седишта.`
                            : "Сите места се веќе доделени. Изберете маса за уште едно место, или отворете ја масата за да преместите."}
                        </p>
                        <ul className="cs-pick-list">
                          {tables.map(({ t, free }) => (
                            <li key={t.elementId}>
                              <button
                                type="button"
                                className="cs-pick-row"
                                disabled={free === 0}
                                onClick={async () => {
                                  close();
                                  await onSeatGuest(guest.id, t.elementId);
                                }}
                              >
                                <span>{tableTitle(t)}</span>
                                <span className="cs-pick-free">{free === 0 ? "Полна" : `${free} слободни`}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </>
                  );
                })()
              : null}
      </>
    );
  }

  return { isPhone, showGuestList, setShowGuestList, openSeatSheet, renderGuestList, renderSheets };
}
