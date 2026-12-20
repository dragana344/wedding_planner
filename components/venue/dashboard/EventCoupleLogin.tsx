"use client";

import { useEffect, useState } from "react";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { regenerateEventPasswordViaApi } from "@/lib/venue/events-client";
import { getEventUsername, generateRandomPassword } from "@/lib/venue/credentials";
import { errorMessage } from "@/lib/venue/user-error";

/** Shown before a new couple password is made (decision 8). */
const REGENERATE_WARNING = "Заедничката најава ќе биде одјавена од сите уреди. Организаторите со свој логин остануваат најавени.";

/**
 * The couple's shared login: its user name and the regenerated password. A
 * hook plus its markup, because the host calls the hook at a fixed place among
 * its own effects (the name is requested on mount, in order with the other
 * mount requests).
 */
export function useCoupleLogin(eventId: string) {
  const { token: managerToken } = useManagerElevation();
  const [username, setUsername] = useState<string | null>(null);
  const [isLoadingUsername, setIsLoadingUsername] = useState(true);
  const [regeneratedPassword, setRegeneratedPassword] = useState<string | null>(null);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [regenerateError, setRegenerateError] = useState<string | null>(null);

  useEffect(() => {
    setIsLoadingUsername(true);
    getEventUsername(eventId)
      .then(setUsername)
      .finally(() => setIsLoadingUsername(false));
  }, [eventId]);

  async function handleRegeneratePassword() {
    // Decision 8: a new password signs everyone out — say so first.
    if (!window.confirm(`${REGENERATE_WARNING}\nДа се генерира нова лозинка?`)) return;
    setRegenerateError(null);
    setIsRegenerating(true);
    try {
      const newPassword = generateRandomPassword();
      await regenerateEventPasswordViaApi(eventId, newPassword, managerToken);
      setRegeneratedPassword(newPassword);
    } catch (err) {
      setRegenerateError(
        errorMessage(err, "Не успеа генерирањето на нова лозинка. Обидете се повторно.")
      );
    } finally {
      setIsRegenerating(false);
    }
  }

  return { username, isLoadingUsername, regeneratedPassword, regenerateError, isRegenerating, handleRegeneratePassword };
}

export type CoupleLogin = ReturnType<typeof useCoupleLogin>;

export function EventCoupleLogin({ login }: { login: CoupleLogin }) {
  const { username, isLoadingUsername, regeneratedPassword, regenerateError, isRegenerating, handleRegeneratePassword } = login;
  const { managerName } = useManagerElevation();
  const canEdit = Boolean(managerName);
  // 0220: a new event's shared login is a throwaway (shared-…) that is retired at once: nothing to show or regenerate.
  if (username?.startsWith("shared-")) return null;
  return (
    <fieldset className="ev-fieldset">
      <legend className="lab-s">Пристап за паровите</legend>
      <p style={{ fontSize: "var(--fs-md)", margin: "0 0 8px" }}>
        Корисничко име: <b>{isLoadingUsername ? "Се вчитува..." : username}</b>
      </p>
      {regeneratedPassword ? (
        <p style={{ fontSize: "var(--fs-md)", fontWeight: 700, color: "var(--gold-lo)", margin: "0 0 8px" }}>
          Нова лозинка (се прикажува само еднаш): {regeneratedPassword}
        </p>
      ) : null}
      {regenerateError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "0 0 8px" }}>{regenerateError}</p> : null}
      {!canEdit ? null : (
        <button type="button" onClick={handleRegeneratePassword} disabled={isRegenerating} className="btn btn-ghost">
          {isRegenerating ? "Се генерира..." : "Генерирај нова лозинка"}
        </button>
      )}
    </fieldset>
  );
}
