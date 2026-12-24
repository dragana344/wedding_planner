"use client";

import { useEffect, useRef, useState } from "react";
import { useManagerElevation } from "./ManagerElevationContext";

/** The manager's name and password: in the account menu and in the window a ManagerNote opens. */
export function ManagerLoginForm({ onDone, onCancel, style }: { onDone: () => void; onCancel: () => void; style?: React.CSSProperties }) {
  const { elevate } = useManagerElevation();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => nameRef.current?.focus(), []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const result = await elevate(name, password);
    setPending(false);
    if (result.ok) onDone();
    else setError(result.error);
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 8, ...style }}>
      <div>
        <label className="lab-s" htmlFor="elevate-name">Име</label>
        <input ref={nameRef} id="elevate-name" className="fld" value={name} onChange={(e) => setName(e.target.value)} required disabled={pending} />
      </div>
      <div>
        <label className="lab-s" htmlFor="elevate-password">Лозинка</label>
        <input id="elevate-password" className="fld" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required disabled={pending} />
      </div>
      {error ? <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-sm)", margin: 0 }}>{error}</p> : null}
      <button type="submit" className="btn btn-gold" disabled={pending}>
        {pending ? "Се најавува..." : "Најави се"}
      </button>
      <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={pending}>
        Откажи
      </button>
      {/* No self-service reset: there's only one email per venue, so
       * a "forgot password" link can't be bound to a specific
       * manager. The app owner's decision is that recovery goes
       * through support instead, who reset it from the admin
       * dashboard after verifying the caller by phone. */}
      <p className="muted" style={{ fontSize: "var(--fs-sm)", margin: 0 }}>
        Ја заборавивте лозинката? Контактирајте поддршка за ресетирање.
      </p>
    </form>
  );
}
