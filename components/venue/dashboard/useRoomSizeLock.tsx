"use client";

import { useEffect, useState } from "react";
import type { FixedElement, RoomLayoutElement } from "@/lib/venue/floorplan";
import { unlockLayoutViaApi, updateRoomViaApi } from "@/lib/venue/rooms-client";
import { errorMessage } from "@/lib/venue/user-error";

/**
 * The manager unlock of the fixed layout and the room size it opens up: the
 * unlock state, the password form (the owner only clicks: no password), the
 * size form with its checks and the messages under them. The server keeps its
 * own unlock for the manager login and checks it on every change. `onResized` hands the saved size (cm) back to the page,
 * which owns the room's current size.
 */
export function useRoomSizeLock({
  roomId,
  managerToken,
  isManager,
  isOwner,
  canEdit,
  widthCm,
  heightCm,
  initialWidthCm,
  initialHeightCm,
  fixedElements,
  layoutElements,
  onResized,
}: {
  roomId: string;
  managerToken: string | null;
  isManager: boolean;
  isOwner: boolean;
  canEdit: boolean;
  widthCm: number;
  heightCm: number;
  initialWidthCm: number;
  initialHeightCm: number;
  fixedElements: FixedElement[];
  layoutElements: RoomLayoutElement[];
  onResized: (widthCm: number, heightCm: number) => void;
}) {
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [widthM, setWidthM] = useState(String(initialWidthCm / 100));
  const [heightM, setHeightM] = useState(String(initialHeightCm / 100));
  const [dimensionsError, setDimensionsError] = useState<string | null>(null);
  const [dimensionsSaved, setDimensionsSaved] = useState(false);

  // De-elevating mid-session (e.g. "Одјави менаџер") drops access to the
  // fixed-layout unlock too — a plain staff session should never keep it open.
  useEffect(() => {
    if (!isManager) setIsUnlocked(false);
  }, [isManager]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError(null);
    if (!isManager) return;
    try {
      await unlockLayoutViaApi(isOwner ? null : passwordInput, managerToken);
      setIsUnlocked(true);
      setPasswordInput("");
    } catch (err) {
      setPasswordError(errorMessage(err, "Распоредот не можеше да се отклучи. Обидете се повторно."));
    }
  }

  async function handleSaveDimensions(e: React.FormEvent) {
    e.preventDefault();
    setDimensionsError(null);
    setDimensionsSaved(false);
    const nextWidthCm = Number(widthM) * 100;
    const nextHeightCm = Number(heightM) * 100;
    if (!Number.isFinite(nextWidthCm) || nextWidthCm <= 0 || !Number.isFinite(nextHeightCm) || nextHeightCm <= 0) {
      setDimensionsError("Внесете важечка ширина и длабочина.");
      return;
    }
    // Shrinking the room under what is already placed would leave those
    // elements outside the plan, where they can no longer be reached.
    const outside = [
      ...fixedElements.map((el) => ({ right: el.x_cm + el.width_cm, bottom: el.y_cm + el.height_cm })),
      ...layoutElements.map((el) => ({ right: el.x_cm + el.width_cm, bottom: el.y_cm + el.length_cm })),
    ].filter((el) => el.right > nextWidthCm || el.bottom > nextHeightCm).length;
    if (outside > 0) {
      setDimensionsError(`${outside} ${outside === 1 ? "елемент би останал" : "елементи би останале"} надвор од просторијата. Прво поместете ги поблиску до горниот лев агол.`);
      return;
    }
    try {
      await updateRoomViaApi(roomId, { width_cm: nextWidthCm, height_cm: nextHeightCm }, managerToken);
      // The page re-fits the zoom here: the room's own width just changed, so
      // the zoom level that fit before may not anymore.
      onResized(nextWidthCm, nextHeightCm);
      setDimensionsSaved(true);
    } catch (err) {
      setDimensionsError(errorMessage(err, "Не успеа зачувувањето на големината. Обидете се повторно."));
    }
  }

  const lockButton = isUnlocked ? (
    <button type="button" className="btn btn-ghost" onClick={() => setIsUnlocked(false)}>
      Заклучи
    </button>
  ) : null;

  const block = (
    <>
      {!canEdit ? null : !isUnlocked ? (
        <form onSubmit={handleUnlock} className="rp-presets">
          {isOwner ? null : (
            <div className="ev-field" style={{ flex: "0 1 260px" }}>
              <label className="lab-s" htmlFor="unlock-password">
                Отклучи фиксен распоред (ѕидови, столбови, врати)
              </label>
              <input
                id="unlock-password"
                className="fld"
                type="password"
                autoComplete="off"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
              />
            </div>
          )}
          <button type="submit" className="btn btn-gold">
            {isOwner ? "Отклучи фиксен распоред (ѕидови, столбови, врати)" : "Отклучи"}
          </button>
        </form>
      ) : (
        <form onSubmit={handleSaveDimensions} className="rp-presets">
          <div className="ev-field" style={{ flex: "0 1 120px" }}>
            <label className="lab-s" htmlFor="room-width">
              Ширина (м)
            </label>
            <input
              id="room-width"
              className="fld"
              type="number"
              min={1}
              step={0.5}
              value={widthM}
              onChange={(e) => setWidthM(e.target.value)}
            />
          </div>
          <div className="ev-field" style={{ flex: "0 1 120px" }}>
            <label className="lab-s" htmlFor="room-height">
              Длабочина (м)
            </label>
            <input
              id="room-height"
              className="fld"
              type="number"
              min={1}
              step={0.5}
              value={heightM}
              onChange={(e) => setHeightM(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-gold">
            Зачувај големина
          </button>
        </form>
      )}
      {passwordError ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>{passwordError}</p> : null}
      {dimensionsError ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>{dimensionsError}</p> : null}
      {dimensionsSaved && !dimensionsError ? (
        <p role="status" style={{ color: "var(--ok)", fontSize: 13.5, margin: 0 }}>
          Големината е зачувана.
        </p>
      ) : null}
      {!canEdit || !isUnlocked ? <p className="muted">Големина на просторијата: {widthCm / 100}м × {heightCm / 100}м</p> : null}
    </>
  );

  return { isUnlocked, lockButton, block };
}
