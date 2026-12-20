"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import { FloorPlanCanvas, type CanvasElement } from "./FloorPlanCanvas";
import {
  numberTables,
  FIXED_TYPE_COLORS,
  MOVABLE_TYPE_COLORS,
  FIXED_LABELS,
  MOVABLE_LABELS,
  TABLE_ROLE_LABELS,
  COUPLE_TABLE_COLOR,
  CREW_TABLE_COLOR,
  type TableRole,
  type FixedElement,
  type FixedElementType,
  type RoomLayoutElement,
  type LayoutElementType,
} from "@/lib/venue/floorplan";
import type { TableType } from "@/lib/venue/rooms";
import { errorMessage } from "@/lib/venue/user-error";
import { openSpot } from "@/lib/venue/open-spot";
import { addRoomElementViaApi, deleteRoomElementViaApi, updateRoomElementViaApi, type NewRoomElement } from "@/lib/venue/rooms-client";
import { Modal } from "./Modal";
import { TableTypeForm } from "@/components/venue/TableTypeForm";
import type { useRoomTableTypes } from "./useRoomTableTypes";

type DecorationInput = { label: string; shape: "round" | "rectangular"; widthCm: number; lengthCm: number };

/** A flower arrangement, lanterns, or anything else with a shape but no
 * chairs — unlike a table type, this is placed once per submit, not saved
 * as a reusable catalog entry. */
function DecorationForm({ onAdd, onCancel }: { onAdd: (input: DecorationInput) => void; onCancel: () => void }) {
  const [label, setLabel] = useState("");
  const [shape, setShape] = useState<DecorationInput["shape"]>("round");
  const [widthCm, setWidthCm] = useState(60);
  const [lengthCm, setLengthCm] = useState(60);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim()) return;
    onAdd({ label: label.trim(), shape, widthCm, lengthCm });
  }

  return (
    <form onSubmit={handleSubmit} className="ev-form">
      <div className="ev-form-grid">
        <div className="ev-field ev-field-wide">
          <label className="lab-s" htmlFor="decoration-label">
            Име <span className="req">*</span>
          </label>
          <input id="decoration-label" className="fld" placeholder="пр. Цвеќиња" value={label} onChange={(e) => setLabel(e.target.value)} required />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="decoration-shape">
            Облик
          </label>
          <select id="decoration-shape" className="fld" value={shape} onChange={(e) => setShape(e.target.value as DecorationInput["shape"])}>
            <option value="round">Тркалезна</option>
            <option value="rectangular">Правоаголна</option>
          </select>
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="decoration-width">
            Ширина (см)
          </label>
          <input id="decoration-width" className="fld" type="number" min={1} value={widthCm} onChange={(e) => setWidthCm(Number(e.target.value))} />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="decoration-length">
            Должина (см)
          </label>
          <input id="decoration-length" className="fld" type="number" min={1} value={lengthCm} onChange={(e) => setLengthCm(Number(e.target.value))} />
        </div>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="submit" className="btn btn-gold">
          Додај
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Откажи
        </button>
      </div>
    </form>
  );
}

/**
 * The elements on the plan: the "add element" palette and the dialog behind
 * "Друго", every request that adds, moves, resizes, rotates or deletes one,
 * and the canvas that shows them. The element lists, the selection and the
 * refetch stay with the page (undo, presets and the size check share them).
 */
export function useRoomElements({
  roomId,
  managerToken,
  canEdit,
  isUnlocked,
  widthCm,
  heightCm,
  fixedElements,
  layoutElements,
  selectedId,
  setSelectedId,
  refresh,
  tableTypes,
  watermarkUrl,
  zoom,
}: {
  roomId: string;
  managerToken: string | null;
  canEdit: boolean;
  isUnlocked: boolean;
  widthCm: number;
  heightCm: number;
  fixedElements: FixedElement[];
  layoutElements: RoomLayoutElement[];
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  refresh: () => Promise<void>;
  tableTypes: ReturnType<typeof useRoomTableTypes>;
  watermarkUrl: string | null;
  /** How much the page's frame scales the canvas, so drags follow the pointer. */
  zoom: number;
}) {
  const [showAddTableType, setShowAddTableType] = useState(false);
  const [addMode, setAddMode] = useState<"table" | "decoration">("table");
  const [actionError, setActionError] = useState<string | null>(null);

  /** A new element on the plan (manager route, kept for "Врати"). */
  async function addElement(element: NewRoomElement): Promise<RoomLayoutElement | FixedElement> {
    return addRoomElementViaApi(roomId, element, managerToken);
  }

  async function handleAddFixed(type: FixedElementType) {
    setActionError(null);
    try {
      const created = await addElement({
          kind: "fixed",
          element_type: type,
          ...openSpot(
            { x_cm: Math.max(0, (widthCm - 100) / 2), y_cm: Math.max(0, (heightCm - 20) / 2) },
            { width_cm: 100, length_cm: 20 },
            { width_cm: widthCm, height_cm: heightCm },
            [...fixedElements, ...layoutElements],
          ),
          width_cm: 100,
          height_cm: 20,
        });
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setActionError(errorMessage(err, "Не успеа додавањето на елементот. Обидете се повторно."));
    }
  }

  async function handleAddMovable(type: LayoutElementType) {
    setActionError(null);
    try {
      const created = await addElement({
          kind: "movable",
          element_type: type,
          ...openSpot(
            { x_cm: Math.max(0, (widthCm - 200) / 2), y_cm: Math.max(0, (heightCm - 150) / 2) },
            { width_cm: 200, length_cm: 150 },
            { width_cm: widthCm, height_cm: heightCm },
            [...fixedElements, ...layoutElements],
          ),
          width_cm: 200,
          length_cm: 150,
        });
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setActionError(errorMessage(err, "Не успеа додавањето на елементот. Обидете се повторно."));
    }
  }

  /** Couple / head tables use a rectangular table type when the room has one. */
  const specialTableType = tableTypes.tableTypes.find((tt) => tt.shape === "rectangular") ?? tableTypes.tableTypes[0] ?? null;

  async function handleAddSpecialTable(role: Exclude<TableRole, "guest">) {
    if (!specialTableType) return;
    setActionError(null);
    try {
      const created = await addElement({
          kind: "movable",
          element_type: "table",
          table_type_id: specialTableType.id,
          table_role: role,
          ...openSpot(
            { x_cm: Math.max(0, (widthCm - specialTableType.width_cm) / 2), y_cm: 100 },
            { width_cm: specialTableType.width_cm, length_cm: specialTableType.length_cm },
            { width_cm: widthCm, height_cm: heightCm },
            [...fixedElements, ...layoutElements],
          ),
          width_cm: specialTableType.width_cm,
          length_cm: specialTableType.length_cm,
          label: null,
        });
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setActionError(errorMessage(err, "Не успеа додавањето на масата. Обидете се повторно."));
    }
  }

  async function handleAddDecoration(input: DecorationInput) {
    setActionError(null);
    try {
      const created = await addElement({
          kind: "movable",
          element_type: "other",
          label: input.label,
          shape: input.shape,
          ...openSpot(
            { x_cm: Math.max(0, (widthCm - input.widthCm) / 2), y_cm: Math.max(0, (heightCm - input.lengthCm) / 2) },
            { width_cm: input.widthCm, length_cm: input.lengthCm },
            { width_cm: widthCm, height_cm: heightCm },
            [...fixedElements, ...layoutElements],
          ),
          width_cm: input.widthCm,
          length_cm: input.lengthCm,
        });
      await refresh();
      setSelectedId(created.id);
      setShowAddTableType(false);
    } catch (err) {
      setActionError(errorMessage(err, "Не успеа додавањето на елементот. Обидете се повторно."));
    }
  }

  async function handleAddTable(tableType: TableType) {
    setActionError(null);
    if (tableTypes.placedCount(tableType.id) >= tableType.quantity) {
      setActionError(`Сите маси од видот „${tableType.name}“ се веќе поставени.`);
      return;
    }
    try {
      const created = await addElement({
          kind: "movable",
          element_type: "table",
          table_type_id: tableType.id,
          ...openSpot(
            { x_cm: Math.max(0, (widthCm - tableType.width_cm) / 2), y_cm: Math.max(0, (heightCm - tableType.length_cm) / 2) },
            { width_cm: tableType.width_cm, length_cm: tableType.length_cm },
            { width_cm: widthCm, height_cm: heightCm },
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
      setActionError(errorMessage(err, "Не успеа додавањето на масата. Обидете се повторно."));
    }
  }

  async function handleMoveEnd(id: string, xCm: number, yCm: number) {
    setActionError(null);
    try {
      if (!canEdit) return;
      const isFixed = fixedElements.some((el) => el.id === id);
      if (isFixed && !isUnlocked) return;
      await updateRoomElementViaApi(roomId, id, isFixed ? "fixed" : "movable", { x_cm: xCm, y_cm: yCm }, managerToken);
      await refresh();
    } catch (err) {
      setActionError(errorMessage(err, "Не успеа поместувањето на елементот. Обидете се повторно."));
    }
  }

  async function handleResizeEnd(id: string, w: number, h: number) {
    setActionError(null);
    try {
      if (!canEdit) return;
      const isFixed = fixedElements.some((el) => el.id === id);
      if (isFixed && !isUnlocked) return;
      await updateRoomElementViaApi(roomId, id, isFixed ? "fixed" : "movable", isFixed ? { width_cm: w, height_cm: h } : { width_cm: w, length_cm: h }, managerToken);
      await refresh();
    } catch (err) {
      setActionError(errorMessage(err, "Не успеа менувањето на големината. Обидете се повторно."));
    }
  }

  async function handleDelete(id: string) {
    setActionError(null);
    try {
      if (!canEdit) return;
      const isFixed = fixedElements.some((el) => el.id === id);
      if (isFixed && !isUnlocked) return;
      await deleteRoomElementViaApi(roomId, id, managerToken, isFixed ? "fixed" : "movable");
      setSelectedId(null);
      await refresh();
    } catch (err) {
      setActionError(errorMessage(err, "Не успеа бришењето на елементот. Обидете се повторно."));
    }
  }

  async function handleRotateEnd(id: string, rotationDeg: number) {
    setActionError(null);
    try {
      if (!canEdit) return;
      const isFixed = fixedElements.some((el) => el.id === id);
      if (isFixed && !isUnlocked) return;
      await updateRoomElementViaApi(roomId, id, isFixed ? "fixed" : "movable", { rotation_deg: rotationDeg }, managerToken);
      await refresh();
    } catch (err) {
      setActionError(errorMessage(err, "Не успеа ротирањето на елементот. Обидете се повторно."));
    }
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
      locked: !canEdit || !isUnlocked,
      rotationDeg: el.rotation_deg,
    })),
    ...layoutElements.map((el) => {
      const tableType = el.table_type_id ? tableTypes.tableTypes.find((tt) => tt.id === el.table_type_id) : null;
      const shape: "rect" | "circle" =
        el.element_type === "table"
          ? tableType?.shape === "rectangular"
            ? "rect"
            : "circle"
          : el.shape === "round"
            ? "circle"
            : "rect";
      const tableNumber = tableNumbers.get(el.id);
      const role = el.table_role ?? "guest";
      const label =
        el.element_type === "table" && role !== "guest"
          ? (el.label ?? TABLE_ROLE_LABELS[role])
          : el.element_type === "table" && tableNumber != null
          ? tableType
            ? `Маса ${tableNumber} (${tableType.seats})`
            : `Маса ${tableNumber}`
          : (el.label ?? MOVABLE_LABELS[el.element_type]);
      return {
        id: el.id,
        x_cm: el.x_cm,
        y_cm: el.y_cm,
        width_cm: el.width_cm,
        height_cm: el.length_cm,
        color:
          el.element_type === "table" && role === "couple"
            ? COUPLE_TABLE_COLOR
            : el.element_type === "table" && role === "crew"
              ? CREW_TABLE_COLOR
              : MOVABLE_TYPE_COLORS[el.element_type],
        label,
        shape,
        rotationDeg: el.rotation_deg,
        seatCount: el.element_type === "table" ? tableType?.seats : undefined,
        locked: !canEdit,
      };
    }),
  ];

  const canvas = (
    <FloorPlanCanvas
      widthCm={widthCm}
      heightCm={heightCm}
      elements={canvasElements}
      selectedElementId={selectedId}
      onSelect={setSelectedId}
      onMoveEnd={handleMoveEnd}
      onResizeEnd={handleResizeEnd}
      onRotateEnd={handleRotateEnd}
      onDelete={handleDelete}
      watermarkUrl={watermarkUrl}
      parentScale={zoom}
    />
  );

  const palette = canEdit ? (
    <div className="rp-palette">
      <p className="rp-palette-title">Додај елемент</p>
      <div className="rp-tile-grid">
        {isUnlocked ? (
          <>
            <button type="button" className="rp-tile" onClick={() => handleAddFixed("wall")}>
              <Icon name="minus" /> Ѕид
            </button>
            <button type="button" className="rp-tile" onClick={() => handleAddFixed("pillar")}>
              <Icon name="box" /> Столб
            </button>
            <button type="button" className="rp-tile" onClick={() => handleAddFixed("door")}>
              <Icon name="key" /> Врата
            </button>
            <button type="button" className="rp-tile" onClick={() => handleAddFixed("bar_fixed")}>
              <Icon name="cutlery" /> Фиксен шанк
            </button>
            <button type="button" className="rp-tile" onClick={() => handleAddFixed("entrance")}>
              <Icon name="right" /> Влез
            </button>
            <button type="button" className="rp-tile" onClick={() => handleAddFixed("wc")}>
              <Icon name="occ" /> WC
            </button>
          </>
        ) : null}
        <button type="button" className="rp-tile" onClick={() => handleAddMovable("stage")}>
          <Icon name="presentation" /> Бина
        </button>
        <button type="button" className="rp-tile" onClick={() => handleAddMovable("dance_floor")}>
          <Icon name="party" /> Танц подиум
        </button>
        <button type="button" className="rp-tile" onClick={() => handleAddMovable("bar_movable")}>
          <Icon name="cutlery" /> Шанк
        </button>
        <button type="button" className="rp-tile" onClick={() => handleAddMovable("music")}>
          <Icon name="mic" /> Музика
        </button>
        <button type="button" className="rp-tile" onClick={() => handleAddMovable("photo_stage")}>
          <Icon name="photo" /> Бина за сликање
        </button>
        <button type="button" className="rp-tile" disabled={!specialTableType} onClick={() => handleAddSpecialTable("couple")}>
          <Icon name="heart" /> Маса на младенците
        </button>
        <button type="button" className="rp-tile" disabled={!specialTableType} onClick={() => handleAddSpecialTable("head")}>
          <Icon name="users" /> Главна маса
        </button>
        <button type="button" className="rp-tile" disabled={!specialTableType} onClick={() => handleAddSpecialTable("crew")}>
          <Icon name="case" /> Маса за музика/фотографи
        </button>
        {tableTypes.renderTiles(handleAddTable)}
        <button type="button" className="rp-tile" onClick={() => setShowAddTableType(true)}>
          <Icon name="plus" /> Друго
        </button>
      </div>
    </div>
  ) : null;

  const error = actionError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{actionError}</p> : null;

  const addModal = showAddTableType ? (
    <Modal title="Додај" onClose={() => setShowAddTableType(false)} hideHeader>
      <div className="modal-head">
        <h2>Додај</h2>
        <button type="button" className="modal-close" onClick={() => setShowAddTableType(false)} aria-label="Затвори">
          <Icon name="x" size="sm" />
        </button>
      </div>
      <div className="ev-calc-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={addMode === "table"} className={`ev-calc-tab${addMode === "table" ? " on" : ""}`} onClick={() => setAddMode("table")}>
          Нов вид маса
        </button>
        <button type="button" role="tab" aria-selected={addMode === "decoration"} className={`ev-calc-tab${addMode === "decoration" ? " on" : ""}`} onClick={() => setAddMode("decoration")}>
          Декорација (без столчиња)
        </button>
      </div>
      {addMode === "table" ? (
        <TableTypeForm
          roomId={roomId}
          onSaved={async () => {
            await tableTypes.reload();
            setShowAddTableType(false);
          }}
          onCancel={() => setShowAddTableType(false)}
        />
      ) : (
        <DecorationForm onAdd={handleAddDecoration} onCancel={() => setShowAddTableType(false)} />
      )}
    </Modal>
  ) : null;

  return { palette, error, addModal, canvas };
}
