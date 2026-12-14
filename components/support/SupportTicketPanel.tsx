"use client";

import { useState } from "react";
import type { SupportTicket } from "@/lib/venue/support";
import { SupportTicketForm } from "./SupportTicketForm";
import { SupportTicketList } from "./SupportTicketList";
import { AddPanel } from "@/components/shared/AddPanel";

/** Form + this caller's own tickets and their conversations, for one of
 * /api/venue/support or /api/couple/support. Owns the list locally so a new
 * ticket or reply shows immediately without a round trip back to the server.
 * A couple's ticket goes to their venue first (decision 7, 0206), so the
 * couple is told so and sees who answered. */
export function SupportTicketPanel({
  endpoint,
  initialTickets,
  requester = "venue",
}: {
  endpoint: string;
  initialTickets: SupportTicket[];
  requester?: "venue" | "couple";
}) {
  const [tickets, setTickets] = useState(initialTickets);

  return (
    <div className="sp-split">
      <AddPanel title="Пријавете проблем" defaultOpen={initialTickets.length === 0} ignoreReadOnly>
        {requester === "couple" ? (
          <p className="ev-hint" style={{ margin: "0 0 12px" }}>
            Вашата порака стигнува до локалот, а по потреба и до нашиот тим.
          </p>
        ) : null}
        <SupportTicketForm endpoint={endpoint} onSubmitted={(ticket) => setTickets((t) => [ticket, ...t])} />
      </AddPanel>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Ваши барања</h2>
        </div>
        <SupportTicketList
          endpoint={endpoint}
          requester={requester}
          tickets={tickets}
          onTicketChange={(ticket) => setTickets((list) => list.map((t) => (t.id === ticket.id ? ticket : t)))}
        />
      </section>
    </div>
  );
}
