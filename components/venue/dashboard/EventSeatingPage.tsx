"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { FloorPlanCanvas, type CanvasElement } from "./FloorPlanCanvas";
import {
  FIXED_TYPE_COLORS,
  MOVABLE_TYPE_COLORS,
  FIXED_LABELS,
  MOVABLE_LABELS,
  TABLE_ROLE_LABELS,
  COUPLE_TABLE_COLOR,
  CREW_TABLE_COLOR,
  type FixedElement,
  type EventLayoutElement,
} from "@/lib/venue/floorplan";
import { type Room, type TableType } from "@/lib/venue/rooms";
import { countOf } from "@/lib/plural";
import { AllTablesView } from "@/components/seating/AllTablesView";
import { SeatingFlags } from "@/components/seating/SeatingFlags";
import { ToolbarMenu, type ToolbarMenuItem } from "@/components/seating/ToolbarMenu";
import { PrinterIcon, QrIcon, SprigIcon } from "@/components/seating/couple-icons";
import "@/components/seating/couple-seating.css";
import { Icon } from "@/components/venue/shell/Icon";
import { occupancyOf, OCCUPANCY_COLORS, OCCUPANCY_LABELS, type Occupancy } from "@/lib/seating/occupancy";
import { tableTitle, type RoomSeating } from "@/lib/seating/types";
import { guestSeatCapacity } from "@/lib/seating/capacity";
import { useCanvasZoom } from "./event-seating/useCanvasZoom";
import { useGuestSeating } from "./event-seating/useGuestSeating";
import { useLayoutEditing } from "./event-seating/useLayoutEditing";
import { useLayoutResets } from "./event-seating/useLayoutResets";
import { useHistoryShortcuts, useSeatHistory } from "./event-seating/useSeatHistory";
import { usePhoneSeating } from "./event-seating/usePhoneSeating";
import { useProposals } from "./event-seating/useProposals";
import { useTableGroups } from "./event-seating/useTableGroups";
import { PALETTE_BUTTON_CLASS, type SeatingActions } from "./event-seating/types";

export type { SeatingActions };

export function EventSeatingPage({
  eventId,
  eventName,
  room,
  initialFixedElements,
  initialLayoutElements,
  initialTableTypes,
  actions,
  skipInitialization = false,
  backHref = "/venue/events",
  backLabel = "← Назад кон настани",
  onBack,
  initialSeating,
  seatingReadOnly = false,
  viewOnly = false,
  viewOnlyNotice,
  printLinks,
  guestCountEstimate = null,
  logoUrl = null,
  look = "venue",
  footer = null,
}: {
  eventId: string;
  eventName: string;
  room: Room;
  initialFixedElements: FixedElement[];
  initialLayoutElements: EventLayoutElement[];
  initialTableTypes: TableType[];
  actions: SeatingActions;
  skipInitialization?: boolean;
  backHref?: string;
  backLabel?: string;
  /** When rendered inside an overlay rather than a routed page, closing it is
   * an in-place state change, not a navigation — pass this instead of relying
   * on backHref/backLabel, which render a real <Link> otherwise. */
  onBack?: () => void;
  initialSeating?: RoomSeating;
  /** Venue staff see the lists but cannot edit them (they cannot read the guest list). */
  seatingReadOnly?: boolean;
  /** Look-only: every element stays put and every editing tool is hidden
   * (venue staff without a manager login, past events). Seat lists are
   * read-only too. Zoom, "Сите маси" and printing still work. */
  viewOnly?: boolean;
  /** Shown above the plan while `viewOnly`, saying why it can't be edited. */
  viewOnlyNotice?: React.ReactNode;
  /** B7: the printable A4 plan and per-table QR cards. */
  printLinks?: { plan: string; qr?: string };
  /** Project A §6: flags when it exceeds this room's current seat capacity. */
  guestCountEstimate?: number | null;
  /** Project C: the venue's own logo, watermarked over the floor plan. */
  logoUrl?: string | null;
  /** "couple": the couple panel's ivory/gold page — title header, one
   * toolbar with drop-down menus, plan card and a Гости / Детали за маса
   * sidebar (couple-seating.css). Same actions and behaviour either way. */
  look?: "venue" | "couple";
  /** Couple look only: shown at the very bottom of the page (the organisation steps' ВРАТИ НАЗАД / ПОНАТАМУ bar). Does not touch the editor. */
  footer?: ReactNode;
}) {
  const [fixedElements] = useState(initialFixedElements);
  const [layoutElements, setLayoutElements] = useState(initialLayoutElements);
  const [tableTypes] = useState(initialTableTypes);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seating, setSeating] = useState<RoomSeating | null>(initialSeating ?? null);
  // "Листа на маси": on the venue look the lists open under the plan; on the
  // couple look they replace the plan and sidebar (План / Листа is a switch).
  const [showAllTables, setShowAllTables] = useState(false);
  const [sideTab, setSideTab] = useState<"guests" | "table">("guests");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const base = { actions, eventId, roomId: room.id, setError };

  // Effects run in the order these pieces are called: the phone's, the zoom
  // fit, the guest drag listener, this page's init effect, then the shortcuts.
  const phone = usePhoneSeating({ look, setShowAllTables });
  const { zoom, wrapRef: canvasWrapRef, controls: zoomControls } = useCanvasZoom(room, look);

  const selectedSeatTable = seating?.tables.find((t) => t.elementId === selectedId) ?? null;
  const selectedTable = layoutElements.find((el) => el.id === selectedId && el.element_type === "table") ?? null;

  const history = useSeatHistory({ ...base, viewOnly, afterApply: () => setSelectedId(null), refresh });
  const guest = useGuestSeating({
    actions,
    eventId,
    roomId: room.id,
    seating,
    setSeating,
    selectedSeatTable,
    refreshHistory: history.refreshHistory,
    seatingReadOnly,
    viewOnly,
  });
  const proposals = useProposals({ ...base, room, tableTypes, refresh, viewOnly });
  const resets = useLayoutResets({
    ...base,
    seating,
    setSeating,
    setLayoutElements,
    setSelectedId,
    refresh,
    refreshHistory: history.refreshHistory,
  });
  const groups = useTableGroups({
    ...base,
    layoutElements,
    setLayoutElements,
    selectedId,
    setSelectedId,
    seatsOf,
    refreshHistory: history.refreshHistory,
  });
  const editing = useLayoutEditing({
    ...base,
    room,
    fixedElements,
    layoutElements,
    tableTypes,
    setSelectedId,
    seatedAt,
    refresh,
  });

  async function refresh() {
    setLayoutElements(await actions.listLayoutElements(eventId, room.id));
    await history.refreshHistory();
    // Layout edits add, drop or shrink tables; the server prunes seats.
    if (actions.getRoomSeating) setSeating(await actions.getRoomSeating(eventId, room.id));
  }

  function seatedAt(elementId: string): number {
    return seating?.seats.filter((s) => s.elementId === elementId).length ?? 0;
  }

  // Guards against React StrictMode's dev-only double-invocation of this
  // effect: without this, initializeEventLayoutFromStandard's list-then-insert
  // can run twice concurrently before either write completes, silently
  // duplicating every copied-in standard element. Keyed by eventId+room.id so
  // a genuine room switch still re-initializes. (Carried over from the
  // original floor-plan-builder plan's live-verification fix.)
  const initializedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const key = `${eventId}:${room.id}`;
    if (initializedKeyRef.current === key) return;
    initializedKeyRef.current = key;
    resets.clearPresetChoice();
    if (skipInitialization) {
      history.enableUndo();
      history.refreshHistory();
      proposals.refreshProposals();
      resets.refreshPresets();
      return;
    }
    (async () => {
      const initial = await actions.initializeFromStandard(eventId, room.id);
      setLayoutElements(initial);
      await actions.captureSnapshot(eventId, room.id);
      history.enableUndo();
      await history.refreshHistory();
      await proposals.refreshProposals();
      await resets.refreshPresets();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, room.id]);

  useHistoryShortcuts({
    hasHistoryState: !!actions.getHistoryState,
    viewOnly,
    undo: history.handleUndo,
    redo: history.handleRedo,
  });

  const seatedCount = guestSeatCapacity(
    layoutElements.map((el) => ({
      element_type: el.element_type,
      table_role: el.table_role,
      seats: el.table_type_id ? tableTypes.find((tt) => tt.id === el.table_type_id)?.seats : undefined,
    })),
  );

  function seatsOf(el: EventLayoutElement): number {
    const fromSeating = seating?.tables.find((t) => t.elementId === el.id)?.capacity;
    if (fromSeating !== undefined) return fromSeating;
    return tableTypes.find((tt) => tt.id === el.table_type_id)?.seats ?? 0;
  }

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
      rotationDeg: el.rotation_deg,
    })),
    ...layoutElements.map((el) => {
      const tableType = el.table_type_id ? tableTypes.find((tt) => tt.id === el.table_type_id) : null;
      const seatTable = seating?.tables.find((t) => t.elementId === el.id);
      const occupancy = seatTable ? occupancyOf(seatTable.capacity, seatedAt(el.id)) : undefined;
      const shape: "rect" | "circle" =
        el.element_type === "table"
          ? tableType?.shape === "rectangular"
            ? "rect"
            : "circle"
          : el.shape === "round"
            ? "circle"
            : "rect";
      const role = el.table_role ?? "guest";
      const label = seatTable
        ? tableTitle(seatTable)
        : el.element_type === "table" && role !== "guest"
          ? (el.label ?? TABLE_ROLE_LABELS[role])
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
              : occupancy
                ? OCCUPANCY_COLORS[occupancy]
                : MOVABLE_TYPE_COLORS[el.element_type],
        occupancy,
        badge: seatTable ? `${seatedAt(el.id)}/${seatTable.capacity}` : undefined,
        label,
        shape,
        rotationDeg: el.rotation_deg,
        locked: viewOnly,
        highlighted: showAllTables && el.id === highlightedId,
        seatCount: el.element_type === "table" ? tableType?.seats : undefined,
      };
    }),
  ];

  /** The couple panel's look of this same editor (see the `look` prop). */
  function renderCouple() {
    const canEdit = !viewOnly;
    const canSeat = !!seating && guest.canDrag;

    const toolItems: ToolbarMenuItem[] = [
      ...(printLinks
        ? [
            { key: "print", label: "Печати план", onSelect: () => window.open(printLinks.plan, "_blank") },
            ...(printLinks.qr ? [{ key: "qr", label: "QR по маса", onSelect: () => window.open(printLinks.qr!, "_blank") }] : []),
          ]
        : []),
      ...(canEdit ? [...history.toolItems(Boolean(printLinks)), ...resets.toolItems()] : []),
    ];

    const selectedLabel = selectedTable ? (canvasElements.find((c) => c.id === selectedTable.id)?.label ?? "Маса") : "";
    const selectedType = selectedTable ? tableTypes.find((tt) => tt.id === selectedTable.table_type_id) : undefined;
    const selectedRole = selectedTable?.table_role ?? "guest";

    return (
      <div className="cs-page">
        <header className="cs-head">
          <SprigIcon className="cs-head-sprig" />
          <div className="cs-head-text">
            <h1 className="cs-title">{room.name}: распоред на седење</h1>
            <span className="cs-seat-pill">
              <Icon name="users" size="sm" />
              {countOf(seatedCount, "седиште", "седишта")}
            </span>
          </div>
          {canEdit && (actions.confirm || actions.sendProposal) ? (
            <button type="button" onClick={proposals.send} disabled={proposals.isSending} className="cs-btn cs-btn-send">
              <Icon name="mail" size="sm" />
              {proposals.sendLabel}
            </button>
          ) : null}
        </header>

        {guestCountEstimate !== null && guestCountEstimate > seatedCount ? (
          <p className="cs-note">
            Бројот на гости ({guestCountEstimate}) го надминува капацитетот на тековниот распоред ({seatedCount}).
          </p>
        ) : null}
        <SeatingFlags flags={seating?.flags} className="cs-note" />
        {viewOnly && viewOnlyNotice ? (
          <div role="status" className="cs-note">
            {viewOnlyNotice}
          </div>
        ) : null}
        {proposals.items ? <div className="cs-proposals">{proposals.items}</div> : null}

        <div className="cs-toolbar">
          {canEdit ? (
            <>
              <ToolbarMenu primary label="Додај елемент" icon="plus" items={editing.addItems} />
              <span className="cs-toolbar-div" aria-hidden />
            </>
          ) : null}
          <div className="cs-tools-wide">
          {printLinks ? (
            <>
              <Link href={printLinks.plan} className="cs-btn" target="_blank">
                <PrinterIcon className="i i-sm" />
                Печати план
              </Link>
              {printLinks.qr ? (
                <Link href={printLinks.qr} className="cs-btn" target="_blank">
                  <QrIcon className="i i-sm" />
                  QR по маса
                </Link>
              ) : null}
            </>
          ) : null}
          {canEdit ? (
            <>
              {history.renderCoupleButtons()}
              {resets.renderCoupleButton()}
            </>
          ) : null}
          </div>
          {toolItems.length > 0 ? (
            <div className="cs-tools-phone">
              <ToolbarMenu label="Алатки" icon="dots" items={toolItems} />
            </div>
          ) : null}
          {seating ? (
            <div className="cs-views" role="group" aria-label="Приказ">
              <button
                type="button"
                aria-pressed={!showAllTables && !(phone.isPhone && phone.showGuestList)}
                onClick={() => {
                  setShowAllTables(false);
                  phone.setShowGuestList(false);
                }}
              >
                <Icon name="tables" size="sm" />
                План
              </button>
              <button
                type="button"
                aria-pressed={showAllTables && !(phone.isPhone && phone.showGuestList)}
                onClick={() => {
                  setShowAllTables(true);
                  phone.setShowGuestList(false);
                }}
              >
                <Icon name="menu" size="sm" />
                {phone.isPhone ? "Маси" : "Листа на маси"}
              </button>
              {phone.isPhone ? (
                <button type="button" aria-pressed={phone.showGuestList} onClick={() => phone.setShowGuestList(true)}>
                  <Icon name="users" size="sm" />
                  Гости
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="cs-error">
            {error}
          </p>
        ) : null}
        {groups.renderCoupleBar()}

        {/* "Листа на маси" takes the plan's place; a picked card is the
            selected table once the couple switches back to План. */}
        {phone.isPhone && phone.showGuestList && seating ? (
          <>
            {guest.seatNotice ? <p className="cs-note">{guest.seatNotice}</p> : null}
            {phone.renderGuestList(seating, guest.readOnly)}
          </>
        ) : showAllTables && seating ? (
          <div className="cs-card cs-list">
            <AllTablesView
              roomName={room.name}
              seating={seating}
              highlightedId={highlightedId}
              onHighlight={(id) => {
                if (phone.isPhone) {
                  setHighlightedId(id ?? highlightedId);
                  if (id ?? highlightedId) {
                    setSelectedId(id ?? highlightedId);
                    guest.setSeatNotice(null);
                    phone.openSeatSheet(id ?? highlightedId, seating);
                  }
                  return;
                }
                setHighlightedId(id);
                if (!id) return;
                setSelectedId(id);
                guest.setSeatNotice(null);
              }}
            />
          </div>
        ) : (
          <div className="cs-body">
            <section className="cs-card cs-plan" aria-label="План на салата">
              <div className="cs-plan-head">
                {seating ? (
                  <ul aria-label="Легенда" className="cs-legend">
                    {(Object.keys(OCCUPANCY_COLORS) as Occupancy[]).map((o) => (
                      <li key={o}>
                        <span className="cs-legend-dot" style={{ background: OCCUPANCY_COLORS[o] }} />
                        {OCCUPANCY_LABELS[o]}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span />
                )}
                {zoomControls}
              </div>
              <div ref={canvasWrapRef} className="cs-canvas">
                <FloorPlanCanvas
                  widthCm={room.width_cm}
                  heightCm={room.height_cm}
                  elements={canvasElements}
                  selectedElementId={selectedId}
                  onSelect={(id) => {
                    setSelectedId(id);
                    guest.setSeatNotice(null);
                    if (!groups.groupMode) phone.openSeatSheet(id, seating);
                  }}
                  onMoveEnd={editing.handleMoveEnd}
                  onResizeEnd={editing.handleResizeEnd}
                  onRotateEnd={editing.handleRotateEnd}
                  onDelete={editing.handleDelete}
                  mode={groups.groupMode ? "select" : "edit"}
                  selectedIds={groups.groupPick}
                  onToggleSelect={groups.toggleGroupPick}
                  groups={groups.groupOutlines}
                  zoom={zoom}
                  watermarkUrl={logoUrl}
                  selectionTone="gold"
                />
              </div>
            </section>

            <aside className="cs-card cs-side" aria-label="Гости и маси">
              <div role="tablist" aria-label="Страничен панел" className="cs-tabs">
                <button type="button" role="tab" aria-selected={sideTab === "guests"} onClick={() => setSideTab("guests")}>
                  <Icon name="users" size="sm" />
                  Гости
                </button>
                <button type="button" role="tab" aria-selected={sideTab === "table"} onClick={() => setSideTab("table")}>
                  <Icon name="help" size="sm" />
                  Детали за маса
                </button>
              </div>
              <div role="tabpanel" className="cs-tabpanel">
                {sideTab === "guests" ? (
                  <>
                    {guest.seatNotice ? <p className="cs-note">{guest.seatNotice}</p> : null}
                    {canSeat && seating ? guest.renderRail("couple") : null}
                    {selectedSeatTable && seating ? (
                      guest.renderPanel("couple")
                    ) : (
                      <p className="cs-empty">Изберете маса на планот за да ги видите и пополните седиштата.</p>
                    )}
                  </>
                ) : selectedTable ? (
                  <div className="cs-details">
                    <h3 className="cs-seats-title">{selectedLabel}</h3>
                    <dl className="cs-facts">
                      {selectedRole !== "guest" ? (
                        <div>
                          <dt>Вид</dt>
                          <dd>{TABLE_ROLE_LABELS[selectedRole]}</dd>
                        </div>
                      ) : null}
                      {selectedType ? (
                        <div>
                          <dt>Тип на маса</dt>
                          <dd>{selectedType.name}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt>Седишта</dt>
                        <dd>{seatsOf(selectedTable)}</dd>
                      </div>
                      {selectedSeatTable ? (
                        <div>
                          <dt>Пополнетост</dt>
                          <dd>
                            {seatedAt(selectedTable.id)}/{selectedSeatTable.capacity} ·{" "}
                            {OCCUPANCY_LABELS[occupancyOf(selectedSeatTable.capacity, seatedAt(selectedTable.id))]}
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                    {actions.relabelElement && canEdit ? editing.renderLabelForm("couple", selectedTable) : null}
                    {canEdit ? (
                      <div className="cs-details-actions">
                        {groups.renderCoupleUngroup()}
                        <button type="button" onClick={() => editing.handleDelete(selectedTable.id)} className="cs-btn cs-btn-danger">
                          <Icon name="trash" size="sm" />
                          Отстрани ја масата
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="cs-empty">Изберете маса на планот за да ги видите деталите.</p>
                )}
              </div>
            </aside>
          </div>
        )}

        {phone.renderSheets({
          seating,
          selectedSeatTable,
          renderPanel: () => guest.renderPanel("sheet"),
          onSeatGuest: guest.seatGuestAtTable,
        })}
        {footer}
      </div>
    );
  }

  if (look === "couple") return renderCouple();

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="mb-4 inline-block text-sm font-medium text-gold-dark"
        >
          {backLabel}
        </button>
      ) : (
        <Link href={backHref} className="mb-4 inline-block text-sm font-medium text-gold-dark">
          {backLabel}
        </Link>
      )}
      <h1 className="mb-1 font-display font-bold text-2xl sm:text-3xl text-neutral-900">{room.name} — Распоред на маси</h1>
      <p className="mb-1 text-sm text-neutral-500">{eventName}</p>
      <p className="mb-2 text-sm font-medium text-neutral-900">
        <span className="inline-flex items-center rounded-full bg-gold-light px-3 py-1">{countOf(seatedCount, "седиште", "седишта")}</span>
      </p>
      {guestCountEstimate !== null && guestCountEstimate > seatedCount ? (
        <p className="mb-6 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
          Бројот на гости ({guestCountEstimate}) го надминува капацитетот на тековниот распоред ({seatedCount}).
        </p>
      ) : null}

      <SeatingFlags flags={seating?.flags} className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800" />
      {viewOnly && viewOnlyNotice ? (
        <div role="status" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
          {viewOnlyNotice}
        </div>
      ) : null}

      <div className="mb-3 flex flex-wrap gap-2">
        {viewOnly ? null : (
        <>
        {editing.renderVenueButtons()}
        {resets.renderVenueButtons()}
        {groups.renderVenueButtons()}
        </>
        )}
        {seating ? (
          <button
            type="button"
            aria-pressed={showAllTables}
            onClick={() => {
              setShowAllTables((v) => !v);
              setHighlightedId(null);
            }}
            className={PALETTE_BUTTON_CLASS}
          >
            Сите маси
          </button>
        ) : null}
      </div>

      {printLinks ? (
        <div className="mb-3 flex flex-wrap gap-2">
          <Link href={printLinks.plan} className={PALETTE_BUTTON_CLASS} target="_blank">
            Печати план
          </Link>
          {printLinks.qr ? (
            <Link href={printLinks.qr} className={PALETTE_BUTTON_CLASS} target="_blank">
              QR по маса
            </Link>
          ) : null}
        </div>
      ) : null}

      {!viewOnly && (actions.confirm || actions.sendProposal) ? (
        <div className="mb-3 space-y-2">
          <button
            type="button"
            onClick={proposals.send}
            disabled={proposals.isSending}
            className="rounded-full bg-gold-dark px-4 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {proposals.sendLabel}
          </button>
          {proposals.items}
        </div>
      ) : null}

      {error ? <p className="mb-2 text-sm text-red-600">{error}</p> : null}

      <div className="mb-2 flex flex-wrap items-center gap-1">
        {zoomControls}
        {history.renderVenueButtons()}
      </div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <div ref={canvasWrapRef} className="min-w-0 flex-1 overflow-x-auto">
        <FloorPlanCanvas
          widthCm={room.width_cm}
          heightCm={room.height_cm}
          elements={canvasElements}
          selectedElementId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            guest.setSeatNotice(null);
          }}
          onMoveEnd={editing.handleMoveEnd}
          onResizeEnd={editing.handleResizeEnd}
          onRotateEnd={editing.handleRotateEnd}
          onDelete={editing.handleDelete}
          mode={groups.groupMode ? "select" : "edit"}
          selectedIds={groups.groupPick}
          onToggleSelect={groups.toggleGroupPick}
          groups={groups.groupOutlines}
          zoom={zoom}
          watermarkUrl={logoUrl}
        />
      </div>
      {selectedTable ? (
        <div className="max-h-[50vh] space-y-3 overflow-auto lg:max-h-none lg:w-80 lg:shrink-0">
          {actions.relabelElement && !viewOnly ? editing.renderLabelForm("venue", selectedTable) : null}
          {selectedSeatTable && seating ? (
          <>
          {guest.seatNotice ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{guest.seatNotice}</p> : null}
          {guest.canDrag ? guest.renderRail("venue") : null}
          {guest.renderPanel("venue", () => setSelectedId(null))}
          </>
          ) : null}
        </div>
      ) : null}
      </div>
      {seating ? (
        <ul aria-label="Легенда" className="mt-3 flex flex-wrap gap-2 text-sm text-neutral-600">
          {(Object.keys(OCCUPANCY_COLORS) as Occupancy[]).map((o) => (
            <li
              key={o}
              className="flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-2.5 py-1 text-xs shadow-sm"
            >
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: OCCUPANCY_COLORS[o] }} />
              {OCCUPANCY_LABELS[o]}
            </li>
          ))}
        </ul>
      ) : null}
      {showAllTables && seating ? (
        <AllTablesView roomName={room.name} seating={seating} highlightedId={highlightedId} onHighlight={setHighlightedId} />
      ) : null}
    </div>
  );
}
