"use client";

import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import type { EventLayoutElement } from "@/lib/venue/floorplan";
import type { RoomSeating } from "@/lib/seating/types";
import type { RoomPreset } from "@/lib/venue/room-presets";
import { errorMessage } from "@/lib/venue/user-error";
import type { ToolbarMenuItem } from "@/components/seating/ToolbarMenu";
import { PALETTE_BUTTON_CLASS, type SeatingBase } from "./types";

/**
 * Replacing the whole layout: back to the standard layout, a saved plan of
 * the room (venue), or the event's agreed baseline (couple). Each asks first
 * when seats would be freed, then replaces the page's elements and reloads
 * history and seats. The saved plans are listed once per event and room by
 * the page's init effect (`refreshPresets`, `clearPresetChoice`).
 */
export function useLayoutResets({
  actions,
  eventId,
  roomId,
  setError,
  seating,
  setSeating,
  setLayoutElements,
  setSelectedId,
  refresh,
  refreshHistory,
}: SeatingBase & {
  seating: RoomSeating | null;
  setSeating: Dispatch<SetStateAction<RoomSeating | null>>;
  setLayoutElements: Dispatch<SetStateAction<EventLayoutElement[]>>;
  setSelectedId: (id: string | null) => void;
  refresh: () => Promise<void>;
  refreshHistory: () => Promise<void>;
}) {
  const room = { id: roomId };
  const [isResettingBaseline, setIsResettingBaseline] = useState(false);
  const [presets, setPresets] = useState<RoomPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState("");
  const [isLoadingPreset, setIsLoadingPreset] = useState(false);

  async function refreshPresets() {
    if (actions.listPresets) setPresets(await actions.listPresets(room.id));
  }

  // Project A §3: couple-only — copies the event's frozen baseline into the draft.
  async function handleResetToBaseline() {
    if (!actions.resetToBaseline) return;
    if (!window.confirm("Да се врати распоредот на првично договорениот? Вашите последни промени во нацрт-распоредот ќе се изгубат (можете да ги вратите со „← Врати“).")) return;
    setError(null);
    setIsResettingBaseline(true);
    try {
      setLayoutElements(await actions.resetToBaseline(eventId, room.id));
      await refreshHistory();
      if (actions.getRoomSeating) setSeating(await actions.getRoomSeating(eventId, room.id));
    } catch (err) {
      setError(errorMessage(err, "Не успеа враќањето на првичниот распоред. Обидете се повторно."));
    } finally {
      setIsResettingBaseline(false);
    }
  }

  async function handleRevert() {
    const seated = seating?.seats.length ?? 0;
    // Standard tables get fresh ids, so every seat in the hall is freed (undo restores them).
    if (seated > 0 && !window.confirm(`Стандардниот распоред ги ослободува сите места во салата (${seated} седнати гости). Можете да ги вратите со „← Врати“.`)) return;
    setError(null);
    try {
      await actions.revertToStandard(eventId, room.id);
      setSelectedId(null);
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Не успеа враќањето на стандардниот распоред. Обидете се повторно."));
    }
  }

  async function handleLoadPreset() {
    if (!actions.loadPreset || !selectedPresetId) return;
    const seated = seating?.seats.length ?? 0;
    const presetName = presets.find((p) => p.id === selectedPresetId)?.name ?? "";
    if (
      !window.confirm(
        `Да се примени планот „${presetName}“? Моменталниот распоред за оваа сала ќе биде заменет.${
          seated > 0 ? ` Сите седнати гости (${seated}) ќе се ослободат.` : ""
        } Можете да се вратите со „← Врати“.`,
      )
    )
      return;
    setError(null);
    setIsLoadingPreset(true);
    try {
      setLayoutElements(await actions.loadPreset(eventId, room.id, selectedPresetId));
      setSelectedId(null);
      await refreshHistory();
      if (actions.getRoomSeating) setSeating(await actions.getRoomSeating(eventId, room.id));
    } catch (err) {
      setError(errorMessage(err, "Не успеа примената на планот. Обидете се повторно."));
    } finally {
      setIsLoadingPreset(false);
    }
  }

  /** The venue look's revert, saved-plan and baseline buttons. */
  const renderVenueButtons = (): ReactNode => (
    <>
      <button type="button" onClick={handleRevert} className={PALETTE_BUTTON_CLASS}>
        Врати на стандарден распоред
      </button>
      {actions.loadPreset && presets.length > 0 ? (
        <>
          <select
            className={PALETTE_BUTTON_CLASS}
            value={selectedPresetId}
            onChange={(e) => setSelectedPresetId(e.target.value)}
            aria-label="Избери зачуван план"
          >
            <option value="">Избери зачуван план…</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={handleLoadPreset} disabled={!selectedPresetId || isLoadingPreset} className={PALETTE_BUTTON_CLASS}>
            {isLoadingPreset ? "Се применува..." : "Примени план"}
          </button>
        </>
      ) : null}
      {actions.resetToBaseline ? (
        <button type="button" onClick={handleResetToBaseline} disabled={isResettingBaseline} className={PALETTE_BUTTON_CLASS}>
          {isResettingBaseline ? "Се враќа..." : "Врати на договорениот распоред"}
        </button>
      ) : null}
    </>
  );

  /** The couple look's baseline button (the caller checks it can edit). */
  const renderCoupleButton = (): ReactNode =>
    actions.resetToBaseline ? (
        <button type="button" onClick={handleResetToBaseline} disabled={isResettingBaseline} className="cs-btn">
          <Icon name="refresh" size="sm" />
          {isResettingBaseline ? "Се враќа..." : "Првичен распоред"}
        </button>
    ) : null;

  /** The same as an entry of the couple look's tools menu on a phone. */
  const toolItems = (): ToolbarMenuItem[] =>
    actions.resetToBaseline
      ? [{ key: "reset", label: "Првичен распоред", onSelect: () => void handleResetToBaseline(), disabled: isResettingBaseline }]
      : [];

  return {
    refreshPresets,
    clearPresetChoice: () => setSelectedPresetId(""),
    renderVenueButtons,
    renderCoupleButton,
    toolItems,
  };
}
