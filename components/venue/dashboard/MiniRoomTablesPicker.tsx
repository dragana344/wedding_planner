"use client";

import { useEffect, useMemo, useState } from "react";
import { listRoomLayoutElements, numberTables, type RoomLayoutElement } from "@/lib/venue/floorplan";
import { countOf } from "@/lib/plural";
import { listTableTypes, type TableType } from "@/lib/venue/rooms";
import { findConflictingTables } from "@/lib/venue/reservations";

const LOAD_ERROR = "Масите на салата не можеа да се вчитаат.";

/**
 * Decision 2: a mini event moved to another hall takes its tables with it
 * only by choosing them again there — the old hall's tables don't exist in
 * the new one. Lists the new hall's tables; the ones booked at the event's
 * hours are shown taken. The save itself is re-checked by the database.
 */
export function MiniRoomTablesPicker({
  roomId,
  roomName,
  date,
  startTime,
  endTime,
  excludeReservationId,
  selected,
  onChange,
  disabled = false,
}: {
  roomId: string;
  roomName: string;
  date: string;
  startTime: string;
  endTime: string | null;
  excludeReservationId: string | null;
  selected: string[];
  onChange: (tableIds: string[]) => void;
  disabled?: boolean;
}) {
  const [layout, setLayout] = useState<RoomLayoutElement[]>([]);
  const [tableTypes, setTableTypes] = useState<TableType[]>([]);
  const [taken, setTaken] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    Promise.all([listRoomLayoutElements(roomId), listTableTypes(roomId)])
      .then(([elements, types]) => {
        if (cancelled) return;
        setLayout(elements);
        setTableTypes(types);
      })
      .catch(() => {
        if (!cancelled) setLoadError(LOAD_ERROR);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  const tables = useMemo(() => {
    const numbers = numberTables(layout);
    return layout
      .filter((el) => el.element_type === "table")
      .map((el) => ({
        id: el.id,
        number: numbers.get(el.id) ?? null,
        seats: (el.table_type_id ? tableTypes.find((t) => t.id === el.table_type_id)?.seats : undefined) ?? 0,
      }))
      .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
  }, [layout, tableTypes]);

  useEffect(() => {
    if (!date || !startTime || tables.length === 0) {
      setTaken([]);
      return;
    }
    let cancelled = false;
    findConflictingTables(roomId, date, startTime, endTime, tables.map((t) => t.id), excludeReservationId)
      .then((ids) => {
        if (!cancelled) setTaken(ids);
      })
      .catch(() => {
        if (!cancelled) setLoadError(LOAD_ERROR);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId, date, startTime, endTime, excludeReservationId, tables]);

  function toggle(id: string) {
    onChange(selected.includes(id) ? selected.filter((t) => t !== id) : [...selected, id]);
  }

  const seats = tables.filter((t) => selected.includes(t.id)).reduce((sum, t) => sum + t.seats, 0);

  return (
    <div className="ev-mini-tables" role="group" aria-label={`Маси во ${roomName}`}>
      <p className="ev-hint" style={{ margin: "0 0 6px" }}>
        Изберете маси во новата сала ({roomName}){selected.length ? ` · ${countOf(selected.length, "маса", "маси")}, ${countOf(seats, "место", "места")}` : ""}.
      </p>
      {loadError ? (
        <p role="alert" className="ev-hint" style={{ color: "var(--bad)" }}>
          {loadError}
        </p>
      ) : null}
      <div className="ev-menu-chips">
        {tables.map((t) => {
          const on = selected.includes(t.id);
          const isTaken = taken.includes(t.id);
          return (
            <div key={t.id} className={on ? "ev-menu-chip is-on" : "ev-menu-chip"}>
              <button
                type="button"
                className="ev-menu-toggle"
                aria-pressed={on}
                disabled={disabled || (isTaken && !on)}
                onClick={() => toggle(t.id)}
              >
                Маса {t.number ?? "без број"} · {countOf(t.seats, "место", "места")}{isTaken ? " · зафатена" : ""}
              </button>
            </div>
          );
        })}
        {tables.length === 0 && !loadError ? <p className="ev-hint">Во оваа сала нема маси.</p> : null}
      </div>
    </div>
  );
}
