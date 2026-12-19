"use client";

import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { CanvasGroup } from "../FloorPlanCanvas";
import type { EventLayoutElement } from "@/lib/venue/floorplan";
import { countOf } from "@/lib/plural";
import { Icon } from "@/components/venue/shell/Icon";
import { errorMessage } from "@/lib/venue/user-error";
import { PALETTE_BUTTON_CLASS, type SeatingBase } from "./types";

/**
 * Table groups (B3): the pick mode and the tables picked in it, group and
 * ungroup, the dashed outline the canvas draws around each group, and the
 * controls of either look. The elements and the selection are the page's.
 */
export function useTableGroups({
  actions,
  eventId,
  roomId,
  setError,
  layoutElements,
  setLayoutElements,
  selectedId,
  setSelectedId,
  seatsOf,
  refreshHistory,
}: SeatingBase & {
  layoutElements: EventLayoutElement[];
  setLayoutElements: Dispatch<SetStateAction<EventLayoutElement[]>>;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  seatsOf: (el: EventLayoutElement) => number;
  refreshHistory: () => Promise<void>;
}) {
  const room = { id: roomId };
  const [groupMode, setGroupMode] = useState(false);
  const [groupPick, setGroupPick] = useState<string[]>([]);

  function toggleGroupPick(id: string) {
    const el = layoutElements.find((e) => e.id === id);
    if (!el || el.element_type !== "table") return;
    setGroupPick((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleGroup() {
    if (!actions.group || groupPick.length < 2) return;
    setError(null);
    try {
      setLayoutElements(await actions.group(eventId, room.id, groupPick));
      setGroupMode(false);
      setGroupPick([]);
      await refreshHistory();
    } catch (err) {
      setError(errorMessage(err, "Не успеа групирањето на масите."));
    }
  }

  async function handleUngroup(groupId: string) {
    if (!actions.ungroup) return;
    setError(null);
    try {
      setLayoutElements(await actions.ungroup(eventId, room.id, groupId));
      await refreshHistory();
    } catch (err) {
      setError(errorMessage(err, "Не успеа разгрупирањето."));
    }
  }

  const selectedGroupId = layoutElements.find((el) => el.id === selectedId)?.group_id ?? null;

  const groupOutlines: CanvasGroup[] = Object.entries(
    layoutElements.reduce<Record<string, EventLayoutElement[]>>((acc, el) => {
      if (el.group_id) (acc[el.group_id] ??= []).push(el);
      return acc;
    }, {}),
  ).map(([id, members]) => {
    const x = Math.min(...members.map((m) => m.x_cm));
    const y = Math.min(...members.map((m) => m.y_cm));
    return {
      id,
      x_cm: x,
      y_cm: y,
      width_cm: Math.max(...members.map((m) => m.x_cm + m.width_cm)) - x,
      height_cm: Math.max(...members.map((m) => m.y_cm + m.length_cm)) - y,
      label: `Група · ${countOf(members.reduce((sum, m) => sum + seatsOf(m), 0), "место", "места")}`,
    };
  });

  /** The venue look's group buttons and the ungroup button. */
  const renderVenueButtons = (): ReactNode => (
    <>
      {actions.group ? (
        groupMode ? (
          <>
            <button type="button" onClick={handleGroup} disabled={groupPick.length < 2} className={PALETTE_BUTTON_CLASS}>
              Групирај ({groupPick.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setGroupMode(false);
                setGroupPick([]);
              }}
              className={PALETTE_BUTTON_CLASS}
            >
              Откажи
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => {
              setGroupMode(true);
              setSelectedId(null);
            }}
            className={PALETTE_BUTTON_CLASS}
          >
            + Групирај маси
          </button>
        )
      ) : null}
      {actions.ungroup && selectedGroupId && !groupMode ? (
        <button type="button" onClick={() => handleUngroup(selectedGroupId)} className={PALETTE_BUTTON_CLASS}>
          Разгрупирај
        </button>
      ) : null}
    </>
  );

  /** The couple look's bar while picking tables to group. */
  const renderCoupleBar = (): ReactNode =>
    groupMode ? (
    <div className="cs-groupbar">
      <span>Изберете ги масите што сакате да ги групирате ({groupPick.length}).</span>
      <button type="button" onClick={handleGroup} disabled={groupPick.length < 2} className="cs-btn cs-btn-primary">
        Групирај ({groupPick.length})
      </button>
      <button
        type="button"
        onClick={() => {
          setGroupMode(false);
          setGroupPick([]);
        }}
        className="cs-btn"
      >
        Откажи
      </button>
    </div>
    ) : null;

  /** The couple look's ungroup button in the table details. */
  const renderCoupleUngroup = (): ReactNode =>
    actions.ungroup && selectedGroupId ? (
      <button type="button" onClick={() => handleUngroup(selectedGroupId)} className="cs-btn">
        <Icon name="ungroup" size="sm" />
        Разгрупирај
      </button>
    ) : null;

  return { groupMode, groupPick, toggleGroupPick, groupOutlines, renderVenueButtons, renderCoupleBar, renderCoupleUngroup };
}
