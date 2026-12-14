"use client";

import type { ReactNode } from "react";
import { PALETTE_BUTTON_CLASS, type SeatingBase } from "./types";
import type { ToolbarMenuItem } from "@/components/seating/ToolbarMenu";
import type { FixedElement, EventLayoutElement, LayoutElementType, TableRole } from "@/lib/venue/floorplan";
import type { Room, TableType } from "@/lib/venue/rooms";
import { openSpot } from "@/lib/venue/open-spot";
import { errorMessage } from "@/lib/venue/user-error";

/**
 * The elements on the plan: adding (stage, dance floor, bar, music, photo
 * stage, the couple / head / crew tables, the room's table types), moving,
 * resizing, rotating, relabelling and deleting them, and the controls that
 * start those. The elements and the selection are the page's; each edit saves
 * through the actions, then `refresh` reloads layout, history and seats.
 */
export function useLayoutEditing({
  actions,
  eventId,
  roomId,
  setError,
  room,
  fixedElements,
  layoutElements,
  tableTypes,
  setSelectedId,
  seatedAt,
  refresh,
}: SeatingBase & {
  room: Room;
  fixedElements: FixedElement[];
  layoutElements: EventLayoutElement[];
  tableTypes: TableType[];
  setSelectedId: (id: string | null) => void;
  seatedAt: (elementId: string) => number;
  refresh: () => Promise<void>;
}) {
  function tablesPlacedForType(tableTypeId: string): number {
    return layoutElements.filter((el) => el.element_type === "table" && el.table_type_id === tableTypeId).length;
  }

  async function handleAddMovable(type: LayoutElementType) {
    setError(null);
    try {
      const created = await actions.addElement({
        event_id: eventId,
        room_id: roomId,
        element_type: type,
        ...openSpot(
          { x_cm: Math.max(0, (room.width_cm - 200) / 2), y_cm: Math.max(0, (room.height_cm - 150) / 2) },
          { width_cm: 200, length_cm: 150 },
          { width_cm: room.width_cm, height_cm: room.height_cm },
          [...fixedElements, ...layoutElements],
        ),
        width_cm: 200,
        length_cm: 150,
      });
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setError(errorMessage(err, "Не успеа додавањето на елементот. Обидете се повторно."));
    }
  }

  /** Couple / head tables use a rectangular table type when the room has one. */
  const specialTableType = tableTypes.find((tt) => tt.shape === "rectangular") ?? tableTypes[0] ?? null;

  async function handleAddSpecialTable(role: Exclude<TableRole, "guest">) {
    if (!specialTableType) return;
    setError(null);
    try {
      const created = await actions.addElement({
        event_id: eventId,
        room_id: roomId,
        element_type: "table",
        table_type_id: specialTableType.id,
        table_role: role,
        ...openSpot(
          { x_cm: Math.max(0, (room.width_cm - specialTableType.width_cm) / 2), y_cm: 100 },
          { width_cm: specialTableType.width_cm, length_cm: specialTableType.length_cm },
          { width_cm: room.width_cm, height_cm: room.height_cm },
          [...fixedElements, ...layoutElements],
        ),
        width_cm: specialTableType.width_cm,
        length_cm: specialTableType.length_cm,
        label: null,
      });
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setError(errorMessage(err, "Не успеа додавањето на масата. Обидете се повторно."));
    }
  }

  async function handleRelabel(id: string, label: string) {
    if (!actions.relabelElement) return;
    setError(null);
    try {
      await actions.relabelElement(id, label.trim() || null);
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Не успеа зачувувањето на ознаката."));
    }
  }

  async function handleAddTable(tableType: TableType) {
    setError(null);
    if (tablesPlacedForType(tableType.id) >= tableType.quantity) {
      setError(`Сите маси од тип „${tableType.name}“ се веќе поставени.`);
      return;
    }
    try {
      const created = await actions.addElement({
        event_id: eventId,
        room_id: roomId,
        element_type: "table",
        table_type_id: tableType.id,
        ...openSpot(
          { x_cm: Math.max(0, (room.width_cm - tableType.width_cm) / 2), y_cm: Math.max(0, (room.height_cm - tableType.length_cm) / 2) },
          { width_cm: tableType.width_cm, length_cm: tableType.length_cm },
          { width_cm: room.width_cm, height_cm: room.height_cm },
          [...fixedElements, ...layoutElements],
        ),
        width_cm: tableType.width_cm,
        length_cm: tableType.length_cm,
        label: null,
        table_role: "guest",
      });
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setError(errorMessage(err, "Не успеа додавањето на масата. Обидете се повторно."));
    }
  }

  async function handleMoveEnd(id: string, xCm: number, yCm: number) {
    if (fixedElements.some((el) => el.id === id)) return;
    setError(null);
    try {
      await actions.moveElement(id, xCm, yCm);
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Не успеа поместувањето на елементот. Обидете се повторно."));
    }
  }

  async function handleResizeEnd(id: string, widthCm: number, heightCm: number) {
    if (fixedElements.some((el) => el.id === id)) return;
    setError(null);
    try {
      await actions.resizeElement(id, widthCm, heightCm);
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Не успеа менувањето на големината на елементот. Обидете се повторно."));
    }
  }

  async function handleDelete(id: string) {
    if (fixedElements.some((el) => el.id === id)) return;
    const seated = seatedAt(id);
    if (seated > 0 && !window.confirm(`Масата има ${seated} седнати гости. Нивните места ќе се ослободат.`)) return;
    setError(null);
    try {
      await actions.deleteElement(id);
      setSelectedId(null);
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Не успеа бришењето на елементот. Обидете се повторно."));
    }
  }

  async function handleRotateEnd(id: string, rotationDeg: number) {
    if (fixedElements.some((el) => el.id === id)) return;
    setError(null);
    try {
      await actions.rotateElement(id, rotationDeg);
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Не успеа ротирањето на елементот. Обидете се повторно."));
    }
  }

  /** The couple look's one "Додај елемент" menu: the room's table types first,
   * then the special tables, then the other elements. */
  const addItems: ToolbarMenuItem[] = [
    ...tableTypes.map((tt) => ({
      key: tt.id,
      label: `${tt.name} (${tablesPlacedForType(tt.id)}/${tt.quantity})`,
      onSelect: () => handleAddTable(tt),
      disabled: tablesPlacedForType(tt.id) >= tt.quantity,
    })),
    { key: "couple", label: "Маса на младенците", onSelect: () => handleAddSpecialTable("couple"), disabled: !specialTableType, separated: tableTypes.length > 0 },
    { key: "head", label: "Главна маса", onSelect: () => handleAddSpecialTable("head"), disabled: !specialTableType },
    { key: "crew", label: "Маса за музика/фотографи", onSelect: () => handleAddSpecialTable("crew"), disabled: !specialTableType },
    { key: "stage", label: "Бина", onSelect: () => handleAddMovable("stage"), separated: true },
    { key: "dance_floor", label: "Танц подиум", onSelect: () => handleAddMovable("dance_floor") },
    { key: "bar_movable", label: "Шанк", onSelect: () => handleAddMovable("bar_movable") },
    { key: "music", label: "Музика", onSelect: () => handleAddMovable("music") },
    { key: "photo_stage", label: "Бина за сликање", onSelect: () => handleAddMovable("photo_stage") },
  ];

  /** The venue look's add buttons. */
  const renderVenueButtons = (): ReactNode => (
    <>
      <button type="button" onClick={() => handleAddMovable("stage")} className={PALETTE_BUTTON_CLASS}>
        + Бина
      </button>
      <button type="button" onClick={() => handleAddMovable("dance_floor")} className={PALETTE_BUTTON_CLASS}>
        + Танц подиум
      </button>
      <button type="button" onClick={() => handleAddMovable("bar_movable")} className={PALETTE_BUTTON_CLASS}>
        + Шанк
      </button>
      <button type="button" onClick={() => handleAddMovable("music")} className={PALETTE_BUTTON_CLASS}>
        + Музика
      </button>
      <button type="button" onClick={() => handleAddMovable("photo_stage")} className={PALETTE_BUTTON_CLASS}>
        + Бина за сликање
      </button>
      <button type="button" onClick={() => handleAddSpecialTable("couple")} disabled={!specialTableType} className={PALETTE_BUTTON_CLASS}>
        + Маса на младенците
      </button>
      <button type="button" onClick={() => handleAddSpecialTable("head")} disabled={!specialTableType} className={PALETTE_BUTTON_CLASS}>
        + Главна маса
      </button>
      <button type="button" onClick={() => handleAddSpecialTable("crew")} disabled={!specialTableType} className={PALETTE_BUTTON_CLASS}>
        + Маса за музика/фотографи
      </button>
      {tableTypes.map((tt) => (
        <button
          key={tt.id}
          type="button"
          onClick={() => handleAddTable(tt)}
          disabled={tablesPlacedForType(tt.id) >= tt.quantity}
          className={PALETTE_BUTTON_CLASS}
        >
          + {tt.name} ({tablesPlacedForType(tt.id)}/{tt.quantity})
        </button>
      ))}
    </>
  );

  /** The label form of the selected table, in either look. */
  const renderLabelForm = (look: "venue" | "couple", selectedTable: EventLayoutElement): ReactNode =>
    look === "couple" ? (
        <form
          key={`label:${selectedTable.id}:${selectedTable.label ?? ""}`}
          className="cs-label-form"
          onSubmit={(e) => {
            e.preventDefault();
            const field = e.currentTarget.elements.namedItem("table-label") as HTMLInputElement;
            handleRelabel(selectedTable.id, field.value);
          }}
        >
          <label htmlFor={`table-label-${selectedTable.id}`}>Ознака на масата</label>
          <div className="cs-label-row">
            <input
              id={`table-label-${selectedTable.id}`}
              name="table-label"
              defaultValue={selectedTable.label ?? ""}
              placeholder="на пр. 12 или Кумови"
              maxLength={200}
            />
            <button type="submit" className="cs-btn">
              Зачувај ознака
            </button>
          </div>
        </form>
    ) : (
        <form
          key={`label:${selectedTable.id}:${selectedTable.label ?? ""}`}
          className="flex items-end gap-2 rounded-2xl border border-neutral-200 bg-white p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const field = e.currentTarget.elements.namedItem("table-label") as HTMLInputElement;
            handleRelabel(selectedTable.id, field.value);
          }}
        >
          <label className="flex-1 text-sm text-neutral-600">
            Ознака на масата
            <input
              name="table-label"
              defaultValue={selectedTable.label ?? ""}
              placeholder="на пр. 12 или Кумови"
              maxLength={200}
              className="mt-1 block w-full rounded-lg border border-neutral-200 px-2 py-1 text-sm text-neutral-900"
            />
          </label>
          <button type="submit" className="rounded-full border border-neutral-200 px-3 py-1 text-sm font-medium text-neutral-700 hover:border-lilac-dark">
            Зачувај ознака
          </button>
        </form>
    );

  return {
    handleMoveEnd,
    handleResizeEnd,
    handleRotateEnd,
    handleDelete,
    tablesPlacedForType,
    addItems,
    renderVenueButtons,
    renderLabelForm,
  };
}
