"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import { listTableTypes, seatsAffectedByTableType, type TableType } from "@/lib/venue/rooms";
import { deleteTableTypeViaApi } from "@/lib/venue/rooms-client";
import type { RoomLayoutElement } from "@/lib/venue/floorplan";
import { errorMessage } from "@/lib/venue/user-error";
import { Modal } from "./Modal";
import { TableTypeForm } from "@/components/venue/TableTypeForm";

/** A menu opens from its tile's left edge; where it would leave the screen, from the right one. */
function keepOnScreen(menu: HTMLDivElement | null) {
  if (!menu) return;
  const left = menu.parentElement!.getBoundingClientRect().left;
  menu.classList.toggle("is-left", left + menu.offsetWidth > document.documentElement.clientWidth - 8);
}

/**
 * The room's table types: the list itself, the palette tile of each type with
 * its menu (use / rename / delete) and the rename dialog. The state lives in
 * the page's hook list (not inside the palette's `canEdit` branch), so an open
 * menu survives the palette being hidden and shown again.
 */
export function useRoomTableTypes({
  roomId,
  managerToken,
  layoutElements,
  initialTableTypes,
}: {
  roomId: string;
  managerToken: string | null;
  layoutElements: RoomLayoutElement[];
  initialTableTypes: TableType[];
}) {
  const [tableTypes, setTableTypes] = useState(initialTableTypes);
  const [openTileMenuId, setOpenTileMenuId] = useState<string | null>(null);
  const openTileMenuRef = useRef<HTMLDivElement | null>(null);
  const [editingTableTypeId, setEditingTableTypeId] = useState<string | null>(null);
  const [confirmingDeleteTableTypeId, setConfirmingDeleteTableTypeId] = useState<string | null>(null);
  const [deleteTableTypeError, setDeleteTableTypeError] = useState<string | null>(null);
  useEffect(() => {
    if (!openTileMenuId) return;
    function onDocMouseDown(e: MouseEvent) {
      if (openTileMenuRef.current && !openTileMenuRef.current.contains(e.target as Node)) {
        setOpenTileMenuId(null);
        setConfirmingDeleteTableTypeId(null);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [openTileMenuId]);

  async function reload() {
    setTableTypes(await listTableTypes(roomId));
  }

  function placedCount(tableTypeId: string): number {
    return layoutElements.filter((el) => el.element_type === "table" && el.table_type_id === tableTypeId).length;
  }

  async function handleTableTypeEdited() {
    await reload();
    setEditingTableTypeId(null);
  }

  async function handleDeleteTableType(tableTypeId: string) {
    setDeleteTableTypeError(null);
    try {
      const affected = await seatsAffectedByTableType(tableTypeId, null);
      if (affected > 0 && !window.confirm(`${affected} седнати гости се на маси од овој вид и ќе го изгубат местото. Продолжи?`)) return;
      await deleteTableTypeViaApi(roomId, tableTypeId, managerToken);
      setConfirmingDeleteTableTypeId(null);
      setOpenTileMenuId(null);
      await reload();
    } catch (err) {
      setDeleteTableTypeError(errorMessage(err, "Не успеа бришењето на видот маса. Обидете се повторно."));
    }
  }

  /** One palette tile per type; "use" is the page's add-table action. */
  function renderTiles(onUse: (tableType: TableType) => void) {
    return tableTypes.map((tt) => (
      <div key={tt.id} className="rp-tile-wrap" ref={openTileMenuId === tt.id ? openTileMenuRef : undefined}>
        <button
          type="button"
          className="rp-tile"
          onClick={() => setOpenTileMenuId(openTileMenuId === tt.id ? null : tt.id)}
        >
          <Icon name="table" /> {tt.name} ({placedCount(tt.id)}/{tt.quantity})
        </button>
        {openTileMenuId === tt.id ? (
          // A new function each time: the question about deleting can be wider than the menu.
          <div className="rp-tile-menu" role="menu" ref={(menu) => keepOnScreen(menu)}>
            {confirmingDeleteTableTypeId === tt.id ? (
              <>
                <p className="rp-tile-menu-note">Да се избрише „{tt.name}“?</p>
                <button
                  type="button"
                  role="menuitem"
                  className="rp-tile-menu-item"
                  style={{ color: "var(--bad)" }}
                  onClick={() => void handleDeleteTableType(tt.id)}
                >
                  Да, избриши
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="rp-tile-menu-item"
                  onClick={() => setConfirmingDeleteTableTypeId(null)}
                >
                  Откажи
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="rp-tile-menu-item"
                  disabled={placedCount(tt.id) >= tt.quantity}
                  onClick={() => {
                    onUse(tt);
                    setOpenTileMenuId(null);
                  }}
                >
                  <Icon name="plus" size="sm" /> Користи во распоредот
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="rp-tile-menu-item"
                  onClick={() => {
                    setEditingTableTypeId(tt.id);
                    setOpenTileMenuId(null);
                  }}
                >
                  <Icon name="edit" size="sm" /> Преименувај
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="rp-tile-menu-item"
                  style={{ color: "var(--bad)" }}
                  onClick={() => setConfirmingDeleteTableTypeId(tt.id)}
                >
                  <Icon name="trash" size="sm" /> Избриши
                </button>
              </>
            )}
          </div>
        ) : null}
      </div>
    ));
  }

  const error = deleteTableTypeError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{deleteTableTypeError}</p> : null;

  const editModal = editingTableTypeId ? (
    <Modal
      title={`Преименувај ${tableTypes.find((t) => t.id === editingTableTypeId)?.name ?? ""}`}
      onClose={() => setEditingTableTypeId(null)}
    >
      <TableTypeForm
        roomId={roomId}
        editingType={tableTypes.find((t) => t.id === editingTableTypeId)!}
        onSaved={handleTableTypeEdited}
        onCancel={() => setEditingTableTypeId(null)}
      />
    </Modal>
  ) : null;

  return { tableTypes, reload, placedCount, renderTiles, error, editModal };
}
