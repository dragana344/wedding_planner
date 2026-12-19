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
  headers,
  listNote,
}: {
  endpoint: string;
  initialTickets: SupportTicket[];
  requester?: "venue" | "couple";
  /** Sent with every request about a ticket (the venue's manager login). */
  headers?: Record<string, string>;
  /** Shown instead of the list, for someone who may write a ticket but not read the earlier ones. */
  listNote?: React.ReactNode;
}) {
  const [tickets, setTickets] = useState(initialTickets);
  const [sent, setSent] = useState(false);

  return (
    <div className="sp-split">
      <AddPanel title="Пријавете проблем" defaultOpen={initialTickets.length === 0} ignoreReadOnly>
        {requester === "couple" ? (
          <p className="ev-hint" style={{ margin: "0 0 12px" }}>
            Вашата порака стигнува до локалот, а по потреба и до нашиот тим.
          </p>
        ) : null}
        <SupportTicketForm
          endpoint={endpoint}
          onSubmitted={(ticket) => {
            setTickets((t) => [ticket, ...t]);
            setSent(true);
          }}
        />
        {listNote && sent ? <p role="status" className="ev-hint" style={{ margin: "12px 0 0" }}>Барањето е испратено.</p> : null}
      </AddPanel>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Ваши барања</h2>
        </div>
        {listNote ?? (
          <SupportTicketList
            endpoint={endpoint}
            requester={requester}
            headers={headers}
            tickets={tickets}
            onTicketChange={(ticket) => setTickets((list) => list.map((t) => (t.id === ticket.id ? ticket : t)))}
          />
        )}
      </section>
    </div>
  );
}
