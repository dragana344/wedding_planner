"use client";

import { useState } from "react";
import { reportElevationRejected, useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { confirmationMatches } from "@/lib/privacy/confirm";
import { errorMessage } from "@/lib/venue/user-error";
import { ManagerLoginButton } from "@/components/venue/shell/ManagerNote";

/**
 * DATA-006: erase this event's couple and guest data (typed confirmation).
 * Always mounted by the host, so the open question and the typed text survive
 * the login or the window's flags changing.
 */
export function EventErasePersonalData({
  eventId,
  coupleNames,
  onChanged,
  onClose,
}: {
  eventId: string;
  /** What has to be typed to confirm. */
  coupleNames: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { managerName, token: managerToken } = useManagerElevation();
  const canEdit = Boolean(managerName);
  const [confirmingErase, setConfirmingErase] = useState(false);
  const [eraseConfirm, setEraseConfirm] = useState("");
  const [isErasing, setIsErasing] = useState(false);
  const [eraseError, setEraseError] = useState<string | null>(null);
  const canErase = confirmationMatches(eraseConfirm, coupleNames);

  async function handleErasePersonalData(e: React.FormEvent) {
    e.preventDefault();
    if (!canErase) return;
    setEraseError(null);
    setIsErasing(true);
    try {
      const res = await fetch("/api/venue/privacy/erase-event", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(managerToken ? { "x-venue-manager-token": managerToken } : {}),
        },
        body: JSON.stringify({ event_id: eventId, confirm: eraseConfirm }),
      });
      if (!res.ok) {
        // A 403: the manager login is no longer valid — drop it everywhere.
        if (res.status === 403) reportElevationRejected();
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Не успеа бришењето на личните податоци.");
      }
      onChanged();
      onClose();
    } catch (err) {
      setEraseError(errorMessage(err, "Не успеа бришењето на личните податоци."));
      setIsErasing(false);
    }
  }

  /* Unlike Финансии/Контакт (hidden entirely for plain staff), this one
      keeps a hint instead: erasure is a destructive, security-sensitive
      action, so staff should see it exists and why they can't use it,
      not have it vanish unexplained (security review finding).
      Gated on canEdit specifically, not the combined `locked` (which also
      folds in readOnly/past-event) — erase is deliberately still available
      on past events, same as deleting the whole event above. The server
      also requires manager elevation (app/api/venue/privacy/erase-event). */
  return (
    <fieldset className="ev-fieldset">
      <legend className="lab-s">Лични податоци</legend>
      {!canEdit ? (
        <>
          <p className="ev-hint">Само менаџер или сопственик може да ги избрише личните податоци.</p>
          <ManagerLoginButton />
        </>
      ) : confirmingErase ? (
        <form onSubmit={handleErasePersonalData}>
          <p className="ev-hint" style={{ margin: "0 0 8px" }}>
            Трајно се бришат гостите, белешките, буџетот, агендата, локациите, поканата, фотографиите и пристапот
            за паровите, како и контактот на славениците. Датумот, просториите и финансиите остануваат.
          </p>
          <div className="ev-field ev-field-wide" style={{ marginBottom: 10 }}>
            <label className="lab-s" htmlFor="erase-confirm">
              За потврда, внесете: <b>{coupleNames}</b>
            </label>
            <input
              id="erase-confirm"
              className="fld"
              value={eraseConfirm}
              onChange={(e) => setEraseConfirm(e.target.value)}
              autoComplete="off"
            />
          </div>
          {eraseError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "0 0 10px" }}>{eraseError}</p> : null}
          <span style={{ display: "flex", gap: 8 }}>
            <button
              type="submit"
              className="btn btn-ghost"
              style={{ color: "var(--bad)" }}
              disabled={!canErase || isErasing}
            >
              {isErasing ? "Се брише..." : "Трајно избриши"}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setConfirmingErase(false);
                setEraseConfirm("");
                setEraseError(null);
              }}
              disabled={isErasing}
            >
              Откажи
            </button>
          </span>
        </form>
      ) : (
        <button
          type="button"
          className="btn btn-ghost"
          style={{ color: "var(--bad)" }}
          onClick={() => setConfirmingErase(true)}
        >
          Избриши ги личните податоци за овој настан
        </button>
      )}
    </fieldset>
  );
}
