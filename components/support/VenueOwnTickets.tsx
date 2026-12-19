"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupportTicket } from "@/lib/venue/support";
import { useManagerElevation, reportElevationRejected } from "@/components/venue/shell/ManagerElevationContext";
import { ManagerNote } from "@/components/venue/shell/ManagerNote";
import { SupportTicketPanel } from "./SupportTicketPanel";

const ENDPOINT = "/api/venue/support";
const LOAD_ERROR = "Барањата не можеа да се вчитаат.";

/**
 * The venue's own tickets to the support team. Anyone signed in can write
 * one; the earlier ones and their answers (payments, restrictions) are the
 * manager's, loaded with the manager login. `openTickets` is set only for a
 * venue with no manager login at all, whose session reads them directly.
 */
export function VenueOwnTickets({ openTickets }: { openTickets: SupportTicket[] | null }) {
  const { token } = useManagerElevation();
  const [loaded, setLoaded] = useState<{ token: string; tickets: SupportTicket[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const headers = useMemo(() => (token ? { "x-venue-manager-token": token } : undefined), [token]);

  useEffect(() => {
    setError(null);
    if (openTickets || !token) return;
    let cancelled = false;
    fetch(ENDPOINT, { headers: { "x-venue-manager-token": token } })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !data) {
          if (res.status === 403) reportElevationRejected(data?.error);
          setError(data?.error ?? LOAD_ERROR);
          return;
        }
        setLoaded({ token, tickets: data.tickets as SupportTicket[] });
      })
      .catch(() => {
        if (!cancelled) setError(LOAD_ERROR);
      });
    return () => {
      cancelled = true;
    };
  }, [openTickets, token]);

  if (openTickets) return <SupportTicketPanel endpoint={ENDPOINT} initialTickets={openTickets} />;
  const tickets = token && loaded?.token === token ? loaded.tickets : null;
  if (tickets) return <SupportTicketPanel key={token} endpoint={ENDPOINT} headers={headers} initialTickets={tickets} />;
  return (
    <SupportTicketPanel
      endpoint={ENDPOINT}
      initialTickets={[]}
      listNote={
        error ? (
          <p role="alert" className="s1-empty">{error}</p>
        ) : token ? (
          <p className="s1-empty">Се вчитува...</p>
        ) : (
          <ManagerNote className="muted">Испратените барања и одговорите ги гледа само менаџер.</ManagerNote>
        )
      }
    />
  );
}
