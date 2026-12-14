"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import type { ToolbarMenuItem } from "@/components/seating/ToolbarMenu";
import { errorMessage } from "@/lib/venue/user-error";
import { PALETTE_BUTTON_CLASS, type SeatingBase } from "./types";

/**
 * Undo and redo: the server's history state, the two actions with their
 * running flags, and the buttons of either look. The page decides what an
 * applied undo means for its own state: `afterApply` clears the selection and
 * `refresh` reloads the layout, the history and the seats. Keyboard shortcuts
 * are `useHistoryShortcuts`, which the page calls after its own init effect.
 */
export function useSeatHistory({
  actions,
  eventId,
  roomId,
  setError,
  viewOnly,
  afterApply,
  refresh,
}: SeatingBase & { viewOnly: boolean; afterApply: () => void; refresh: () => Promise<void> }) {
  const room = { id: roomId };
  const [canUndo, setCanUndo] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [isRedoing, setIsRedoing] = useState(false);

  async function refreshHistory() {
    if (actions.getHistoryState) setHistory(await actions.getHistoryState(eventId, room.id));
  }

  async function handleUndo() {
    if (isUndoing) return;
    setError(null);
    setIsUndoing(true);
    try {
      await actions.undo(eventId, room.id);
      if (!actions.getHistoryState) setCanUndo(false);
      afterApply();
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Нема што да се врати."));
    } finally {
      setIsUndoing(false);
    }
  }

  async function handleRedo() {
    if (isRedoing || !actions.redo) return;
    setError(null);
    setIsRedoing(true);
    try {
      await actions.redo(eventId, room.id);
      afterApply();
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Нема што да се повтори."));
    } finally {
      setIsRedoing(false);
    }
  }

  const undoDisabled = actions.getHistoryState ? !history.canUndo || isUndoing : !canUndo || isUndoing;
  const redoDisabled = !history.canRedo || isRedoing;

  /** The venue look's undo / redo pills (nothing when view-only). */
  const renderVenueButtons = (): ReactNode =>
    viewOnly ? null : actions.getHistoryState ? (
          <>
            <button type="button" onClick={handleUndo} disabled={!history.canUndo || isUndoing} className={`${PALETTE_BUTTON_CLASS} ml-2`} title="Ctrl+Z">
              ← Врати
            </button>
            <button type="button" onClick={handleRedo} disabled={!history.canRedo || isRedoing} className={PALETTE_BUTTON_CLASS} title="Shift+Ctrl+Z">
              Повтори →
            </button>
          </>
        ) : (
          <button type="button" onClick={handleUndo} disabled={!canUndo || isUndoing} className={`${PALETTE_BUTTON_CLASS} ml-2`}>
            {isUndoing ? "Се враќа..." : "← Врати"}
          </button>
        );

  /** The couple look's undo / redo buttons (the caller hides them when view-only). */
  const renderCoupleButtons = (): ReactNode => (
    <>
            <button
              type="button"
              onClick={handleUndo}
              disabled={actions.getHistoryState ? !history.canUndo || isUndoing : !canUndo || isUndoing}
              className="cs-btn"
              title="Ctrl+Z"
            >
              <Icon name="left" size="sm" />
              Врати
            </button>
            {actions.redo ? (
              <button type="button" onClick={handleRedo} disabled={!history.canRedo || isRedoing} className="cs-btn" title="Shift+Ctrl+Z">
                <Icon name="right" size="sm" />
                Повтори
              </button>
            ) : null}
    </>
  );

  /** Undo / redo as entries of the couple look's tools menu on a phone. */
  const toolItems = (separated: boolean): ToolbarMenuItem[] => [
    { key: "undo", label: "← Врати", onSelect: () => void handleUndo(), disabled: undoDisabled, separated },
    ...(actions.redo ? [{ key: "redo", label: "Повтори →", onSelect: () => void handleRedo(), disabled: redoDisabled }] : []),
  ];

  return {
    refreshHistory,
    /** The init effect: a loaded layout can be undone. */
    enableUndo: () => setCanUndo(true),
    renderVenueButtons,
    renderCoupleButtons,
    toolItems,
    handleUndo,
    handleRedo,
  };
}

/**
 * Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z, except while typing in a field. The window
 * listener always runs the latest undo / redo (ref pattern) and exists only
 * with a server history state and an editable plan.
 */
export function useHistoryShortcuts({
  hasHistoryState,
  viewOnly,
  undo,
  redo,
}: {
  hasHistoryState: boolean;
  viewOnly: boolean;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}) {
  const undoRef = useRef(undo);
  const redoRef = useRef(redo);
  useEffect(() => {
    undoRef.current = undo;
    redoRef.current = redo;
  });
  useEffect(() => {
    if (!hasHistoryState || viewOnly) return;
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      if (e.shiftKey) redoRef.current();
      else undoRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasHistoryState, viewOnly]);
}
