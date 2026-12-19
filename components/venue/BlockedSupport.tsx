"use client";

import { useState } from "react";
import type { SupportTicket } from "@/lib/venue/support";
import { ManagerElevationProvider, useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { VenueOwnTickets } from "@/components/support/VenueOwnTickets";
import { VenueCoupleTickets } from "@/components/support/VenueCoupleTickets";

/**
 * Group E decision 4: the whole Поддршка area stays open on BlockedScreen —
 * the venue's own tickets and its couples' tickets (decision 7), which only
 * an elevated manager reads (`tickets` is set only for a venue with no
 * manager login). The panel's account menu (where a manager
 * normally signs in) is out of reach while blocked, so the sign-in is here.
 * A blocked venue's name is not read, so its id ties the sign-in to the venue.
 */
export function BlockedSupport({ venueId, tickets, unreadCoupleTickets }: { venueId: string; tickets: SupportTicket[] | null; unreadCoupleTickets: number }) {
  return (
    <ManagerElevationProvider venueName={venueId}>
      <ManagerSignIn />
      <VenueCoupleTickets unreadCount={unreadCoupleTickets} />
      <VenueOwnTickets openTickets={tickets} />
    </ManagerElevationProvider>
  );
}

function ManagerSignIn() {
  const { managerName, elevate, deAuthorize } = useManagerElevation();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const result = await elevate(name, password);
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setName("");
    setPassword("");
  }

  if (managerName) {
    return (
      <p style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "0 0 16px" }}>
        Менаџер: <b>{managerName}</b>
        <button type="button" className="btn btn-ghost" onClick={deAuthorize}>
          Одјави се од менаџер
        </button>
      </p>
    );
  }
  return (
    <form onSubmit={submit} className="panel" style={{ padding: 16, margin: "0 0 16px", display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
      <p className="muted" style={{ flexBasis: "100%", margin: 0 }}>
        Пораките од парови и одговорите од поддршка ги чита менаџер.
      </p>
      <div>
        <label className="lab-s" htmlFor="blocked-elevate-name">
          Име
        </label>
        <input id="blocked-elevate-name" className="fld" value={name} onChange={(e) => setName(e.target.value)} required disabled={pending} />
      </div>
      <div>
        <label className="lab-s" htmlFor="blocked-elevate-password">
          Лозинка
        </label>
        <input
          id="blocked-elevate-password"
          className="fld"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          disabled={pending}
        />
      </div>
      <button type="submit" className="btn btn-ghost" disabled={pending}>
        {pending ? "Се најавува..." : "Најави се како менаџер"}
      </button>
      {error ? (
        <p className="auth-error" role="alert" style={{ flexBasis: "100%", margin: 0 }}>
          {error}
        </p>
      ) : null}
    </form>
  );
}
