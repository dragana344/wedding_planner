"use client";

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { VenueCoupleTicket, VenueTicketMessage } from "@/lib/support/venue-couple-tickets";
import { formatMkDate, formatVenueDatePadded } from "@/lib/date";
import { SUPPORT_STATUS_LABEL, SUPPORT_STATUS_PILL } from "@/lib/support/status";
import { useManagerElevation, reportElevationRejected } from "@/components/venue/shell/ManagerElevationContext";
import { ThreadMessages, ThreadReplyForm } from "./ThreadMessages";
import { ManagerLoginButton } from "@/components/venue/shell/ManagerNote";

// "Пораки од парови" (decision 7, 0206): the venue's couples' support
// tickets, on the venue's Поддршка page. A ticket's text can carry personal
// details, so — like the couple's contacts (0117) — only an elevated manager
// loads them, from /api/venue/support/couples with the elevation token; a
// plain staff session is never sent them and only sees how many are new.

const ENDPOINT = "/api/venue/support/couples";
const MANAGER_TOKEN_HEADER = "x-venue-manager-token";
const LOAD_ERROR = "Пораките не можеа да се вчитаат.";
const THREAD_ERROR = "Разговорот не можеше да се вчита.";
const SEND_ERROR = "Пораката не се испрати. Обидете се повторно.";
const FORWARD_CONFIRM = "Да се препрати барањето до администраторот? И понатаму ќе можете да го читате и да одговарате.";

type Fail = { ok: false; error: string };

async function call<T>(token: string, path: string, fallback: string, init?: { method: "POST"; body?: unknown }): Promise<({ ok: true } & T) | Fail> {
  try {
    const res = await fetch(`${ENDPOINT}${path}`, {
      method: init?.method ?? "GET",
      headers: { [MANAGER_TOKEN_HEADER]: token, ...(init ? { "Content-Type": "application/json" } : {}) },
      ...(init ? { body: JSON.stringify(init.body ?? {}) } : {}),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      if (res.status === 403) reportElevationRejected(data?.error);
      return { ok: false, error: data?.error ?? fallback };
    }
    return { ...(data as T), ok: true };
  } catch {
    return { ok: false, error: fallback };
  }
}

export function VenueCoupleTickets({ unreadCount }: { unreadCount: number }) {
  const { managerName, token } = useManagerElevation();
  const [tickets, setTickets] = useState<VenueCoupleTicket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setTickets(null);
      setError(null);
      setOpenId(null);
      return;
    }
    let cancelled = false;
    call<{ tickets: VenueCoupleTicket[] }>(token, "", LOAD_ERROR).then((r) => {
      if (cancelled) return;
      if (r.ok) setTickets(r.tickets);
      else setError(r.error);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const replace = (ticket: VenueCoupleTicket) => setTickets((list) => (list ?? []).map((t) => (t.id === ticket.id ? ticket : t)));
  const newCount = tickets ? tickets.filter((t) => t.venueUnread).length : unreadCount;

  return (
    <section className="panel" aria-labelledby="couple-tickets-title">
      <div className="panel-h">
        <h2 className="panel-t" id="couple-tickets-title">
          Пораки од парови
        </h2>
        {newCount > 0 ? <span className="pill p-bad">{newCount === 1 ? "1 нова" : `${newCount} нови`}</span> : null}
      </div>
      {!managerName || !token ? (
        <div className="s1-empty">
          <p style={{ margin: "0 0 8px" }}>Пораките од парови ги гледа менаџер. Најавете се како менаџер за да ги прочитате и одговорите.</p>
          <ManagerLoginButton />
        </div>
      ) : error ? (
        <p role="alert" className="s1-empty" style={{ color: "var(--bad)" }}>
          {error}
        </p>
      ) : tickets === null ? (
        <p className="s1-empty">Се вчитува...</p>
      ) : tickets.length === 0 ? (
        <p className="s1-empty">Нема пораки од парови.</p>
      ) : (
        <table className="s1-tbl sup-tbl">
          <thead>
            <tr>
              <th>Последно</th>
              <th>Пар</th>
              <th>Тема</th>
              <th>Статус</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tickets.map((t) => {
              const open = openId === t.id;
              return (
                <Fragment key={t.id}>
                  <tr>
                    <td>{formatVenueDatePadded(t.lastMessageAt)}</td>
                    <td>
                      {t.coupleNames}
                      {t.eventDate ? <div className="muted">{formatMkDate(t.eventDate)}</div> : null}
                    </td>
                    <td>
                      {t.problem}
                      {t.venueUnread ? (
                        <span className="pill p-bad" style={{ marginLeft: 8 }}>
                          Нова порака
                        </span>
                      ) : null}
                      {t.routing === "forwarded" ? (
                        <span className="pill p-warn" style={{ marginLeft: 8 }}>
                          Препратено
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span className={`pill ${SUPPORT_STATUS_PILL[t.status]}`}>{SUPPORT_STATUS_LABEL[t.status]}</span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-s"
                        aria-expanded={open}
                        aria-label={`${open ? "Затвори" : "Отвори"} разговор: ${t.problem}`}
                        onClick={() => setOpenId(open ? null : t.id)}
                      >
                        {open ? "Затвори" : "Разговор"}
                      </button>
                    </td>
                  </tr>
                  {open ? (
                    <tr>
                      <td colSpan={5}>
                        <CoupleTicketThread token={token} ticket={t} onTicketChange={replace} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** One couple ticket from the venue's side: the thread, the answer form, and close / reopen / forward. */
function CoupleTicketThread({
  token,
  ticket,
  onTicketChange,
}: {
  token: string;
  ticket: VenueCoupleTicket;
  onTicketChange: (ticket: VenueCoupleTicket) => void;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState<VenueTicketMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    call<{ ticket: VenueCoupleTicket; messages: VenueTicketMessage[] }>(token, `/${ticket.id}`, THREAD_ERROR).then((r) => {
      if (cancelled) return;
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setMessages(r.messages);
      onTicketChange(r.ticket);
      // Opening it cleared the "new" marker: refresh the sidebar's count.
      if (ticket.venueUnread) router.refresh();
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, ticket.id]);

  async function send(body: string): Promise<boolean> {
    setError(null);
    const r = await call<{ ticket: VenueCoupleTicket; message: VenueTicketMessage }>(token, `/${ticket.id}`, SEND_ERROR, { method: "POST", body: { body } });
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    setMessages((m) => [...(m ?? []), r.message]);
    onTicketChange(r.ticket);
    return true;
  }

  async function change(path: "/status" | "/forward", body?: unknown) {
    setError(null);
    setBusy(true);
    const r = await call<{ ticket: VenueCoupleTicket }>(token, `/${ticket.id}${path}`, "Не успеа промената. Обидете се повторно.", { method: "POST", body });
    setBusy(false);
    if (r.ok) onTicketChange(r.ticket);
    else setError(r.error);
  }

  const forwardedNote = [ticket.forwardedBy, ticket.forwardedAt ? formatVenueDatePadded(ticket.forwardedAt) : null].filter(Boolean).join(", ");
  const entries = [
    { id: `${ticket.id}-desc`, mine: false, author: ticket.name, body: ticket.description, createdAt: ticket.createdAt },
    ...(messages ?? []).map((m) => ({
      id: m.id,
      mine: m.author === "venue",
      author: m.author === "venue" ? `Локалот${m.authorName ? ` · ${m.authorName}` : ""}` : m.author === "admin" ? "Администратор" : ticket.name,
      body: m.body,
      createdAt: m.createdAt,
    })),
  ];

  return (
    <div className="sp-ticket">
      {ticket.routing === "forwarded" ? (
        <p className="muted" style={{ margin: 0, fontSize: "var(--fs-md)" }}>
          Препратено до администраторот{forwardedNote ? ` (${forwardedNote})` : ""}. Сè уште можете да го читате и да одговарате.
        </p>
      ) : null}
      {messages === null && !error ? <p className="muted">Се вчитува...</p> : <ThreadMessages entries={entries} empty="" />}
      {error ? (
        <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>
          {error}
        </p>
      ) : null}
      {messages !== null ? (
        <>
          <ThreadReplyForm id={`couple-ticket-reply-${ticket.id}`} label="Ваш одговор" placeholder="Одговор до парот..." onSend={send} />
          {ticket.routing === "venue" ? (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {ticket.status === "done" ? (
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => change("/status", { status: "in_progress" })}>
                  Отвори повторно
                </button>
              ) : (
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => change("/status", { status: "done" })}>
                  Означи како решено
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-s"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(FORWARD_CONFIRM)) void change("/forward");
                }}
              >
                Препрати до администраторот
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
