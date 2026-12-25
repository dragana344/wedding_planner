"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useEffect, useMemo, useState } from "react";
import { FloorPlanCanvas, type CanvasElement } from "./FloorPlanCanvas";
import { usePlanZoom } from "./usePlanZoom";
import {
  listFixedElements,
  listRoomLayoutElements,
  numberTables,
  FIXED_LABELS,
  FIXED_TYPE_COLORS,
  MOVABLE_LABELS,
  type FixedElement,
  type RoomLayoutElement,
} from "@/lib/venue/floorplan";
import { getRoomById, listTableTypes, type Room, type TableType } from "@/lib/venue/rooms";
import { countOf } from "@/lib/plural";
import { getTableAvailability, getReservationForEvent, type Reservation } from "@/lib/venue/reservations";
import { setReservationTablesViaApi } from "@/lib/venue/reservations-client";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { useStaffNameGate } from "@/components/venue/shell/StaffNamePrompt";
import { errorMessage } from "@/lib/venue/user-error";
import { getVenueLogoUrl } from "@/lib/venue/venue-profile";

const LOAD_ERROR = "Податоците не можеа да се вчитаат.";

/**
 * Project B §3: the only place a mini-event's tables are ever touched — a
 * mini-event gets no seating editor at all (no draft, no baseline), just
 * this room's floor plan, reusing the exact table-picker, availability
 * coloring and conflict check Резервации already has. Always staff-
 * assisted, matching the standing decision this never becomes self-service.
 */
export function MiniEventTablesTab({ eventId, ended = false }: { eventId: string; /** The event is over: its tables are shown, not changed. */ ended?: boolean }) {
  // Decision 6: saved through the server, with the manager's or the staff member's own name.
  const { token: managerToken } = useManagerElevation();
  const venueReadOnly = useReadOnly();
  const readOnly = venueReadOnly || ended;
  const staff = useStaffNameGate();
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [fixedElements, setFixedElements] = useState<FixedElement[]>([]);
  const [layoutElements, setLayoutElements] = useState<RoomLayoutElement[]>([]);
  const [tableTypes, setTableTypes] = useState<TableType[]>([]);
  const [reservedTableIds, setReservedTableIds] = useState<string[]>([]);
  const [selectedTableIds, setSelectedTableIds] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const { boxRef, zoom } = usePlanZoom(room);
  const failedToLoad = () => setLoadError(LOAD_ERROR);

  useEffect(() => {
    let cancelled = false;
    getReservationForEvent(eventId)
      .then(async (res) => {
        if (cancelled || !res) return;
        setReservation(res);
        setSelectedTableIds(res.table_ids);
        const [roomRow, fixed, layout, types, logo] = await Promise.all([
          getRoomById(res.room_id),
          listFixedElements(res.room_id),
          listRoomLayoutElements(res.room_id),
          listTableTypes(res.room_id),
          getVenueLogoUrl(res.venue_id),
        ]);
        if (cancelled) return;
        setRoom(roomRow);
        setFixedElements(fixed);
        setLayoutElements(layout);
        setTableTypes(types);
        setLogoUrl(logo);
      })
      .catch(() => {
        if (!cancelled) failedToLoad();
      });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  useEffect(() => {
    if (!reservation) return;
    const allTableIds = layoutElements.filter((el) => el.element_type === "table").map((el) => el.id);
    if (allTableIds.length === 0) {
      setReservedTableIds([]);
      return;
    }
    let cancelled = false;
    getTableAvailability(reservation.room_id, reservation.date, reservation.start_time, allTableIds, reservation.id)
      .then(({ reserved }) => {
        if (!cancelled) setReservedTableIds(reserved);
      })
      .catch(() => {
        if (!cancelled) failedToLoad();
      });
    return () => {
      cancelled = true;
    };
  }, [reservation, layoutElements]);

  function toggleTable(id: string) {
    setSaveStatus(null);
    setSelectedTableIds((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  }

  const tableNumbers = useMemo(() => numberTables(layoutElements), [layoutElements]);

  const canvasElements: CanvasElement[] = [
    ...fixedElements.map((el) => ({
      id: el.id,
      x_cm: el.x_cm,
      y_cm: el.y_cm,
      width_cm: el.width_cm,
      height_cm: el.height_cm,
      color: FIXED_TYPE_COLORS[el.element_type],
      label: el.label ?? FIXED_LABELS[el.element_type],
      shape: "rect" as const,
      locked: true,
    })),
    ...layoutElements.map((el) => {
      const isTable = el.element_type === "table";
      const tableType = el.table_type_id ? tableTypes.find((tt) => tt.id === el.table_type_id) : null;
      const shape: "rect" | "circle" = isTable && tableType?.shape === "round" ? "circle" : "rect";
      const selected = selectedTableIds.includes(el.id);
      const reserved = isTable && reservedTableIds.includes(el.id);
      const color = !isTable ? "#737373" : selected ? "#F59E0B" : reserved ? "#DC2626" : "#16A34A";
      const tableNumber = tableNumbers.get(el.id);
      const label =
        isTable && tableNumber != null
          ? tableType
            ? `${tableNumber} (${tableType.seats})`
            : String(tableNumber)
          : (el.label ?? tableType?.name ?? MOVABLE_LABELS[el.element_type]);
      return {
        id: el.id,
        x_cm: el.x_cm,
        y_cm: el.y_cm,
        width_cm: el.width_cm,
        height_cm: el.length_cm,
        color,
        label,
        shape,
        locked: !isTable,
        seatCount: isTable ? tableType?.seats : undefined,
      };
    }),
  ];

  const selectedCapacity = selectedTableIds.reduce((sum, id) => {
    const el = layoutElements.find((l) => l.id === id);
    const tableType = el?.table_type_id ? tableTypes.find((tt) => tt.id === el.table_type_id) : null;
    return sum + (tableType?.seats ?? 0);
  }, 0);

  function handleSave() {
    staff.withName((staffName) => void save(staffName));
  }
  async function save(staffName: string | null) {
    if (!reservation) return;
    setSaveError(null);
    setSaveStatus(null);
    setIsSaving(true);
    try {
      const updated = await setReservationTablesViaApi(reservation.id, selectedTableIds, managerToken, staffName);
      setReservation(updated);
      setSaveStatus("Зачувано.");
    } catch (err) {
      setSaveError(errorMessage(err, "Не успеа зачувувањето на масите. Обидете се повторно."));
    } finally {
      setIsSaving(false);
    }
  }

  if (loadError) return <p role="alert">{loadError}</p>;
  if (!reservation || !room) return <p className="ev-hint">Се вчитува...</p>;

  return (
    <div>
      <p className="ev-hint" style={{ marginBottom: 10 }}>
        {ended
          ? "Настанот заврши, масите повеќе не се менуваат."
          : "Изберете кои маси му требаат на настанот. Ако се смени бројот на гости, вратете се овде и додадете или тргнете маси."}
      </p>
      <p className="lab-s" style={{ marginBottom: 10 }}>
        {countOf(selectedTableIds.length, "маса", "маси")} · {countOf(selectedCapacity, "седиште", "седишта")}
      </p>
      <div ref={boxRef} className="ev-plan">
        <FloorPlanCanvas
          widthCm={room.width_cm}
          heightCm={room.height_cm}
          elements={canvasElements}
          selectedElementId={null}
          onSelect={() => {}}
          onMoveEnd={() => {}}
          onResizeEnd={() => {}}
          onRotateEnd={() => {}}
          onDelete={() => {}}
          mode="select"
          selectedIds={selectedTableIds}
          onToggleSelect={readOnly ? () => {} : toggleTable}
          watermarkUrl={logoUrl}
          zoom={zoom}
        />
      </div>
      <div className="qb-legend" style={{ marginTop: 10 }}>
        <span><i style={{ background: "#16A34A" }} /> Слободна</span>
        <span><i style={{ background: "#DC2626" }} /> Резервирана</span>
        <span><i style={{ background: "#F59E0B" }} /> Избрана</span>
      </div>
      {saveError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "8px 0 0" }}>{saveError}</p> : null}
      {saveStatus ? <p className="muted" style={{ margin: "8px 0 0" }}>{saveStatus}</p> : null}
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 16 }}>
        <button type="button" className="btn btn-gold" onClick={handleSave} disabled={isSaving || readOnly}>
          {isSaving ? "Се зачувува..." : "Зачувај маси"}
        </button>
        {staff.line}
      </div>
      {staff.dialog}
    </div>
  );
}
