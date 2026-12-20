"use client";

import { useEffect, useRef, useState } from "react";
import { roomHistoryStepState } from "@/lib/venue/room-layout-history";
import { roomLayoutStepViaApi } from "@/lib/venue/rooms-client";
import type { FixedElement, RoomLayoutElement } from "@/lib/venue/floorplan";
import { errorMessage } from "@/lib/venue/user-error";

/**
 * Undo/redo of the plan: button state, the two manager-route steps, the
 * Ctrl/Cmd+Z shortcuts and the error line. A step hands the plan it returns
 * to the page's element lists. `reload` re-reads which steps are possible.
 */
export function useRoomHistory({
  roomId,
  managerToken,
  canEdit,
  setLayoutElements,
  setFixedElements,
}: {
  roomId: string;
  managerToken: string | null;
  canEdit: boolean;
  setLayoutElements: (elements: RoomLayoutElement[]) => void;
  setFixedElements: (fixed: FixedElement[]) => void;
}) {
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [isUndoing, setIsUndoing] = useState(false);
  const [isRedoing, setIsRedoing] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  async function reload() {
    setHistory(await roomHistoryStepState(roomId));
  }

  async function handleUndo() {
    setHistoryError(null);
    setIsUndoing(true);
    try {
      const { elements, fixed } = await roomLayoutStepViaApi(roomId, "undo", managerToken);
      setLayoutElements(elements);
      setFixedElements(fixed);
      await reload();
    } catch (err) {
      setHistoryError(errorMessage(err, "Не успеа враќањето. Обидете се повторно."));
    } finally {
      setIsUndoing(false);
    }
  }

  async function handleRedo() {
    setHistoryError(null);
    setIsRedoing(true);
    try {
      const { elements, fixed } = await roomLayoutStepViaApi(roomId, "redo", managerToken);
      setLayoutElements(elements);
      setFixedElements(fixed);
      await reload();
    } catch (err) {
      setHistoryError(errorMessage(err, "Не успеа повторувањето. Обидете се повторно."));
    } finally {
      setIsRedoing(false);
    }
  }

  // Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z, except while typing in a field.
  const undoRef = useRef(handleUndo);
  const redoRef = useRef(handleRedo);
  const canEditRef = useRef(canEdit);
  useEffect(() => {
    undoRef.current = handleUndo;
    redoRef.current = handleRedo;
    canEditRef.current = canEdit;
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      if (!canEditRef.current) return;
      e.preventDefault();
      if (e.shiftKey) redoRef.current();
      else undoRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const controls = canEdit ? (
    <div role="group" aria-label="Историја">
      <button type="button" className="btn btn-ghost" onClick={() => void handleUndo()} disabled={!history.canUndo || isUndoing} title="Ctrl+Z">
        <span className="phone-only">←&nbsp;</span>Назад
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => void handleRedo()} disabled={!history.canRedo || isRedoing} title="Shift+Ctrl+Z">
        Напред<span className="phone-only">&nbsp;→</span>
      </button>
    </div>
  ) : null;

  const error = historyError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{historyError}</p> : null;

  return { reload, controls, error };
}
