"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { useManagerElevation, reportElevationRejected } from "./ManagerElevationContext";
import { ManagerLoginForm } from "./ManagerLoginForm";
import { forgetManagerSession } from "./manager-session";
import { MIN_PASSWORD_LENGTH } from "@/lib/security/password";

export function AccountMenu({ venueName }: { venueName: string }) {
  const [open, setOpen] = useState(false);
  const [showElevateForm, setShowElevateForm] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [showChangePasswordForm, setShowChangePasswordForm] = useState(false);
  const [currentManagerPassword, setCurrentManagerPassword] = useState("");
  const [newManagerPassword, setNewManagerPassword] = useState("");
  const [changePasswordStatus, setChangePasswordStatus] = useState<string | null>(null);
  const [changePasswordIsError, setChangePasswordIsError] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { managerName, token, deAuthorize } = useManagerElevation();

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setShowElevateForm(false);
        setShowChangePasswordForm(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        setShowElevateForm(false);
        setShowChangePasswordForm(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function handleSignOut() {
    setIsSigningOut(true);
    forgetManagerSession();
    await createBrowserSupabaseClient().auth.signOut({ scope: "local" });
    // A hard navigation, not router.push: the login page's server-side
    // check reads the session from cookies, and a client-side transition
    // right after signOut() can race ahead of the auth SDK's cookie clear,
    // landing back on the venue dashboard instead of /login.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/login";
  }

  /** Back to the menu list from either form, forgetting what was typed. */
  function backToMenu() {
    setShowElevateForm(false);
    setShowChangePasswordForm(false);
    setChangePasswordStatus(null);
    setCurrentManagerPassword("");
    setNewManagerPassword("");
  }

  // After a successful change the manager login has just ended (see below),
  // so the form gives way to the message and a way back.
  const passwordChanged = changePasswordStatus !== null && !changePasswordIsError;

  async function handleChangePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setChangePasswordStatus(null);
    setIsChangingPassword(true);
    try {
      const response = await fetch("/api/venue/managers/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-venue-manager-token": token ?? "" },
        body: JSON.stringify({ currentPassword: currentManagerPassword, newPassword: newManagerPassword }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 403) reportElevationRejected(data?.error);
        setChangePasswordIsError(true);
        setChangePasswordStatus(data?.error ?? "Лозинката не можеше да се смени.");
        return;
      }
      setCurrentManagerPassword("");
      setNewManagerPassword("");
      setChangePasswordIsError(false);
      setChangePasswordStatus("Лозинката е сменета. Најавете се повторно како менаџер со новата лозинка.");
      // The server just revoked every elevation for this manager, including
      // the one this tab is holding (final review finding) — drop it here
      // too, instead of leaving the UI showing a token the server no longer
      // honours.
      deAuthorize();
    } catch {
      setChangePasswordIsError(true);
      setChangePasswordStatus("Лозинката не можеше да се смени.");
    } finally {
      setIsChangingPassword(false);
    }
  }

  return (
    <div className="who-wrap" ref={wrapRef}>
      <button className="who" type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}>
        <Icon name="user-circle" size="lg" style={{ color: "var(--ink-2)" }} />
        <span>
          <span className="n">{venueName}</span>
          {managerName ? (
            <>
              <br />
              <span className="r">{`Менаџер: ${managerName}`}</span>
            </>
          ) : null}
        </span>
        <Icon name="down" size="sm" style={{ color: "var(--faint)" }} />
      </button>
      {open ? (
        <div className="who-menu" role="menu">
          {/* Where the button is only an icon (app/panel-top.css), the menu says whose account it is. */}
          <p className="who-id" role="presentation">
            <b>{venueName}</b>
            {managerName ? <span>{`Менаџер: ${managerName}`}</span> : null}
          </p>
          {showElevateForm ? (
            <ManagerLoginForm
              style={{ padding: "6px 10px" }}
              onCancel={backToMenu}
              onDone={() => {
                backToMenu();
                setOpen(false);
              }}
            />
          ) : showChangePasswordForm ? (
            <form onSubmit={handleChangePasswordSubmit} style={{ display: "flex", flexDirection: "column", gap: 8, padding: "6px 10px" }}>
              {passwordChanged ? (
                <>
                  <p role="status" style={{ color: "var(--ok)", fontSize: "var(--fs-sm)", margin: 0 }}>{changePasswordStatus}</p>
                  <button type="button" className="btn btn-ghost" onClick={backToMenu}>
                    Назад
                  </button>
                </>
              ) : (
                <>
                  <div>
                    <label className="lab-s" htmlFor="change-password-current">Тековна лозинка</label>
                    <input
                      id="change-password-current"
                      className="fld"
                      type="password"
                      autoComplete="current-password"
                      value={currentManagerPassword}
                      onChange={(e) => setCurrentManagerPassword(e.target.value)}
                      required
                      disabled={isChangingPassword}
                    />
                  </div>
                  <div>
                    <label className="lab-s" htmlFor="change-password-new">Нова лозинка</label>
                    <input
                      id="change-password-new"
                      className="fld"
                      type="password"
                      autoComplete="new-password"
                      value={newManagerPassword}
                      onChange={(e) => setNewManagerPassword(e.target.value)}
                      minLength={MIN_PASSWORD_LENGTH}
                      required
                      disabled={isChangingPassword}
                    />
                  </div>
                  {changePasswordStatus ? <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-sm)", margin: 0 }}>{changePasswordStatus}</p> : null}
                  <button type="submit" className="btn btn-gold" disabled={isChangingPassword}>
                    {isChangingPassword ? "Се зачувува..." : "Зачувај"}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={backToMenu} disabled={isChangingPassword}>
                    Откажи
                  </button>
                </>
              )}
            </form>
          ) : (
            <>
              {managerName ? (
                <>
                  <button type="button" role="menuitem" onClick={() => setShowChangePasswordForm(true)}>
                    <Icon name="gear" size="sm" /> Смени ја мојата лозинка
                  </button>
                  <button type="button" role="menuitem" onClick={() => { deAuthorize(); setOpen(false); }}>
                    <Icon name="login" size="sm" /> Одјави се од менаџер
                  </button>
                </>
              ) : (
                <button type="button" role="menuitem" onClick={() => setShowElevateForm(true)}>
                  <Icon name="user-circle" size="sm" /> Најави се како менаџер
                </button>
              )}
              <button type="button" role="menuitem" onClick={handleSignOut} disabled={isSigningOut}>
                <Icon name="login" size="sm" /> {isSigningOut ? "Се одјавува..." : "Одјави се"}
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
