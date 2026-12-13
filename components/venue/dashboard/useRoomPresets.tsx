"use client";

import { useState } from "react";
import { listRoomPresets, type RoomPreset } from "@/lib/venue/room-presets";
import { loadRoomPresetViaApi, saveRoomPresetViaApi } from "@/lib/venue/rooms-client";
import { errorMessage } from "@/lib/venue/user-error";

/**
 * Saved plans of the room: the list, the chosen one, load and save, with the
 * markup of the presets block. The state lives outside the block's `canEdit`
 * branch, so a chosen plan and a typed name survive it being hidden.
 * `renderBlock` takes what the page knows later than this hook is called:
 * whether the fixed layout is unlocked and the refresh to run after a plan
 * replaced the layout.
 */
export function useRoomPresets({
  roomId,
  managerToken,
  canEdit,
}: {
  roomId: string;
  managerToken: string | null;
  canEdit: boolean;
}) {
  const [presets, setPresets] = useState<RoomPreset[]>([]);
  const [presetName, setPresetName] = useState("");
  const [selectedPresetId, setSelectedPresetId] = useState("");
  const [presetError, setPresetError] = useState<string | null>(null);
  const [presetSaved, setPresetSaved] = useState(false);
  const [presetBusy, setPresetBusy] = useState(false);

  async function reload() {
    setPresets(await listRoomPresets(roomId));
  }

  async function handleSavePreset(e: React.FormEvent) {
    e.preventDefault();
    setPresetError(null);
    setPresetSaved(false);
    const name = presetName.trim();
    if (!name) {
      setPresetError("Внесете име за планот.");
      return;
    }
    setPresetBusy(true);
    try {
      await saveRoomPresetViaApi(roomId, name, managerToken);
      await reload();
      setPresetName("");
      setPresetSaved(true);
    } catch (err) {
      setPresetError(errorMessage(err, "Планот не можеше да се зачува."));
    } finally {
      setPresetBusy(false);
    }
  }

  async function handleLoadPreset(onLoaded: () => Promise<void>) {
    setPresetError(null);
    setPresetSaved(false);
    if (!selectedPresetId) return;
    if (!window.confirm("Со ова ќе се замени тековниот распоред на масите со избраниот план (можете да го вратите со „Врати“). Продолжи?")) return;
    setPresetBusy(true);
    try {
      await loadRoomPresetViaApi(roomId, selectedPresetId, managerToken);
      await onLoaded();
    } catch (err) {
      setPresetError(errorMessage(err, "Планот не можеше да се вчита."));
    } finally {
      setPresetBusy(false);
    }
  }

  const renderBlock = (isUnlocked: boolean, onLoaded: () => Promise<void>) => canEdit ? (
    <div className="rp-presets">
      <div className="ev-field" style={{ flex: "0 1 220px" }}>
        <label className="lab-s" htmlFor="preset-load">
          Зачувани планови
        </label>
        <select id="preset-load" className="fld" value={selectedPresetId} onChange={(e) => setSelectedPresetId(e.target.value)}>
          <option value="">Избери план...</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <button type="button" className="btn btn-gold" disabled={!selectedPresetId || presetBusy} onClick={() => void handleLoadPreset(onLoaded)}>
        Вчитај план
      </button>
      {isUnlocked ? (
        <form onSubmit={handleSavePreset} className="rp-presets-save">
          <div className="ev-field" style={{ flex: "0 1 220px" }}>
            <label className="lab-s" htmlFor="preset-name">
              Зачувај го тековниот распоред како план
            </label>
            <input id="preset-name" className="fld" value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="пр. Стандарден" />
          </div>
          <button type="submit" className="btn btn-gold" disabled={presetBusy}>
            Зачувај план
          </button>
        </form>
      ) : null}
      {presetError ? <p className="rp-presets-note" style={{ color: "var(--bad)" }}>{presetError}</p> : null}
      {presetSaved && !presetError ? (
        <p role="status" className="rp-presets-note" style={{ color: "var(--ok)" }}>
          Планот е зачуван.
        </p>
      ) : null}
    </div>
  ) : null;

  return { reload, renderBlock };
}
