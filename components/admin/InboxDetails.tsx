"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { attempt } from "@/components/admin/attempt";
import type { InboxTicket, InboxTicketMessage, MessageRow } from "@/lib/admin/queries";
import { deleteMessage, replyToTicket, setMessageStatus, setTicketStatus } from "@/app/admin/(panel)/messages/actions";
import { ThreadMessages, ThreadReplyForm } from "@/components/support/ThreadMessages";
import { StatusButtons } from "./StatusButtons";

/** Status + delete for a public contact message. The sender has no account,
 * so the answer goes out by e-mail; the status records that it was handled. */
export function ContactMessageActions({ message }: { message: MessageRow }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      <StatusButtons status={message.status} onChange={(status) => setMessageStatus({ id: message.id, status })} />
      <button
        type="button"
        className="btn btn-ghost"
        disabled={pending}
        onClick={async () => {
          if (!window.confirm("Да се избрише пораката?")) return;
          setPending(true);
          setError(null);
          const r = await attempt(() => deleteMessage({ id: message.id }));
          if (r.ok) return router.push("/admin/messages");
          setPending(false);
          setError(r.error);
        }}
      >
        Избриши
      </button>
      {error ? (
        <span role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-sm)" }}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** A venue/couple ticket's conversation, from the team's side. */
export function AdminTicketThread({ ticket, messages }: { ticket: InboxTicket; messages: InboxTicketMessage[] }) {
  const [error, setError] = useState<string | null>(null);
  const entries = [
    { id: `${ticket.id}-desc`, mine: false, author: ticket.name, body: ticket.description, createdAt: ticket.createdAt },
    ...messages.map((m) => ({
      id: m.id,
      mine: m.author === "admin",
      author:
        m.author === "admin"
          ? (m.adminEmail ?? "Тим за поддршка")
          : m.author === "venue"
            ? `Локалот${m.authorName ? ` · ${m.authorName}` : ""}`
            : ticket.name,
      body: m.body,
      createdAt: m.createdAt,
    })),
  ];

  return (
    <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
        <StatusButtons status={ticket.status} onChange={(status) => setTicketStatus({ id: ticket.id, status })} />
        <ThreadMessages entries={entries} empty="" />
        {error ? (
          <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>
            {error}
          </p>
        ) : null}
        <ThreadReplyForm
          id="admin-ticket-reply"
          label="Одговор"
          placeholder={ticket.submittedBy === "couple" ? "Одговор до парот..." : "Одговор до локалот..."}
          submitLabel="Испрати одговор"
          onSend={async (body) => {
            const r = await attempt(() => replyToTicket({ id: ticket.id, body }));
            setError(r.ok ? null : r.error);
            return r.ok;
          }}
        />
    </div>
  );
}
