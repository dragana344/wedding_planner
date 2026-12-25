"use client";

import { useContext } from "react";
import { Modal } from "@/components/venue/dashboard/Modal";
import { ManagerElevationContext } from "./ManagerElevationContext";
import { ManagerLoginForm } from "./ManagerLoginForm";

/** Opens the manager sign-in over the page. Nothing where the page has no such window (BlockedScreen). */
export function ManagerLoginButton({ className = "btn btn-ghost" }: { className?: string }) {
  const openLogin = useContext(ManagerElevationContext)?.openLogin;
  if (!openLogin) return null;
  return (
    <button type="button" className={className} onClick={openLogin}>
      Отклучи како менаџер
    </button>
  );
}

/** "Managers only" message with the sign-in right there. */
export function ManagerNote({ children, className = "", role }: { children: React.ReactNode; className?: string; role?: "status" }) {
  return (
    <div className={`mgr-note ${className}`} role={role}>
      <span>{children}</span>
      <ManagerLoginButton />
    </div>
  );
}

/** The window itself; PanelShell renders it once, inside the panel's styles. */
export function ManagerLoginModal() {
  const ctx = useContext(ManagerElevationContext);
  if (!ctx?.loginOpen || !ctx.closeLogin) return null;
  return (
    <Modal title="Најава како менаџер" onClose={ctx.closeLogin} small>
      <ManagerLoginForm onDone={ctx.closeLogin} onCancel={ctx.closeLogin} />
    </Modal>
  );
}
