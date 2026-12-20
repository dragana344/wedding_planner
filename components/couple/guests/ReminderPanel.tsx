"use client";

import { useState } from "react";
import type { Guest } from "@/lib/couple/guests";
import { countOf } from "@/lib/plural";
import { jsonOrThrow } from "@/lib/couple/client-utils";
import { reminderMessage, shareLinks } from "@/lib/couple/invite-share";
import { isoToSkopjeLocal, skopjeLocalToIso } from "@/lib/skopje-time";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { guestLink, useOrigin, type ShareContext } from "@/components/couple/guests/InviteSend";
import { formatVenueDateTime } from "@/lib/date";
import { TimeInput } from "@/components/shared/TimeInput";

/** Mirrors lib/couple/reminders `Reminder` (a server-only module). */
export interface ReminderView {
  sendAt: string;
  status: "scheduled" | "sending" | "sent" | "cancelled";
  isDefault: boolean;
  sentAt: string | null;
  sentCount: number;
  /** The event's date changed and took the reminder with it (0203), or switched it off: too close to send on time (0204). Optional for older callers. */
  dateChange?: "moved" | "reset" | "too_close" | "moved_after_sent" | null;
  /** The couple pressed "Остави како што е" for the current send time. Optional for older callers. */
  confirmed?: boolean;
}

function formatSkopje(iso: string): string {
  return formatVenueDateTime(iso, { time: true });
}

/** "05.07.2027 10:00" on the Skopje clock, for the date-change note. */
function formatSkopjePadded(iso: string): string {
  const local = isoToSkopjeLocal(iso);
  return `${local.slice(8, 10)}.${local.slice(5, 7)}.${local.slice(0, 4)} ${local.slice(11, 16)}`;
}

/** When the last reminder email to this guest failed; null/absent = it did not or it went through. */
function failedAt(g: Guest): string | null {
  return (g as Guest & { reminder_failed_at?: string | null }).reminder_failed_at ?? null;
}

/**
 * A10: the reminder email to guests who said yes or "later" (default 15 days
 * before at 10:00), and the guests to remind by hand: those without email,
 * or everyone while email sending is off.
 */
export function ReminderPanel({
  initial,
  guests,
  share,
}: {
  initial: ReminderView;
  guests: Guest[];
  share: ShareContext;
}) {
  const origin = useOrigin();
  // After the event nothing more is sent: only what happened stays.
  const readOnly = useReadOnly();
  const [reminder, setReminder] = useState(initial);
  const [when, setWhen] = useState(isoToSkopjeLocal(initial.sendAt));
  const [enabled, setEnabled] = useState(initial.status !== "cancelled");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mountedAt] = useState(() => Date.now());
  const done = reminder.status === "sent" || reminder.status === "sending";
  // After "Прати сега" the time is in the past but the cron has not picked it up yet.
  const pendingSend = reminder.status === "scheduled" && new Date(reminder.sendAt).getTime() < mountedAt;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated: ReminderView = await jsonOrThrow(
        await fetch("/api/couple/reminder", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ send_at: skopjeLocalToIso(when), enabled }),
        }),
      );
      setReminder(updated);
      setNotice("Потсетникот е зачуван.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа зачувувањето на потсетникот.");
    } finally {
      setBusy(false);
    }
  }

  const toRemind = guests.filter(
    (g) =>
      (g.rsvp_status === "confirmed" || g.rsvp_status === "later") &&
      // Switched off by the date change: nobody gets the email, so everyone is offered here.
      (!share.emailEnabled || !g.email || (g.added_manually && !g.invitation_sent_at && !g.rsvp_changed_via_link_at) || reminder.dateChange === "too_close" || reminder.dateChange === "moved_after_sent"),
  );

  // Guests the last email did not reach (the server clears the mark once one gets through).
  const failed = guests.filter((g) => failedAt(g));

  function manualLinks(g: Guest) {
    const links = shareLinks(
      g.phone,
      reminderMessage({
        guestName: g.full_name,
        coupleNames: share.coupleNames,
        eventDate: share.eventDate,
        venueName: share.venueName,
        eventType: share.eventType,
        menuCount: share.menuCount,
        link: guestLink(share, origin, g),
        closed: share.answersClosed,
      }),
    );
    return (
      <span className="cg-remind-links">
        <a href={links.whatsapp} target="_blank" rel="noopener noreferrer" className="btn btn-ghost">
          WhatsApp
        </a>
        <a href={links.viber} target="_blank" rel="noopener noreferrer" className="btn btn-ghost">
          Viber
        </a>
      </span>
    );
  }

  return (
    <section id="reminder" className="ev" style={{ display: "flex", flexDirection: "column", gap: 10, scrollMarginTop: 90 }}>
      <h2 className="panel-t" style={{ margin: 0 }}>
        Потсетник до гостите
      </h2>
      <p style={{ margin: 0, fontSize: "var(--fs-md)", color: "var(--muted)" }}>
        Email до гостите што потврдиле или ќе одговорат подоцна.
      </p>
      {readOnly ? null : (
      <p style={{ margin: 0, fontSize: "var(--fs-md)", color: "var(--muted)" }}>
        Ако не направите ништо, потсетникот се праќа сам 15 дена пред настанот; 2–3 дена претходно ќе ве известиме.
      </p>
      )}

      {reminder.dateChange && !done && !readOnly ? (
        <p role="status" style={{ margin: 0, padding: "8px 12px", borderRadius: 9, background: "var(--gold-tint)", fontSize: "var(--fs-md)" }}>
          {reminder.dateChange === "moved_after_sent"
            ? "Датумот на настанот е променет по праќањето. Изберете време за нов потсетник или оставете го исклучен."
            : reminder.dateChange === "too_close"
            ? "Потсетникот не е испратен автоматски - датумот е преблиску. Испратете го рачно ако сакате."
            : reminder.dateChange === "reset"
              ? `Датумот на настанот е променет - потсетникот е вратен на стандардното време: ${formatSkopjePadded(reminder.sendAt)}.`
              : `Датумот на настанот е променет - потсетникот е поместен на ${formatSkopjePadded(reminder.sendAt)}.`}
        </p>
      ) : null}

      {readOnly && !done ? (
        <p style={{ margin: 0, fontSize: "var(--fs-md)" }}>Потсетникот не е испратен.</p>
      ) : pendingSend ? (
        <p style={{ margin: 0, fontSize: "var(--fs-md)" }}>Потсетникот ќе се прати при следното праќање - најдоцна до утре.</p>
      ) : done ? (
        <p style={{ margin: 0, fontSize: "var(--fs-md)" }}>
          {reminder.status === "sent" && reminder.sentAt
            ? `Испратен ${formatSkopje(reminder.sentAt)} до ${countOf(reminder.sentCount, "гостин", "гости")}.`
            : "Потсетникот се праќа."}
        </p>
      ) : (
        <form onSubmit={save} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <span role="group" aria-label="Кога да се прати потсетникот" className="cg-remind-when">
            <input
              type="date"
              aria-label="Датум на потсетникот"
              className="fld"
              value={when.slice(0, 10)}
              onChange={(e) => setWhen(`${e.target.value}T${when.slice(11, 16)}`)}
              required
            />
            <TimeInput
              aria-label="Време на потсетникот"
              className="fld cg-remind-time"
              value={when.slice(11, 16)}
              onChange={(time) => setWhen(`${when.slice(0, 10)}T${time}`)}
              required
            />
          </span>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--fs-md)" }}>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Прати потсетник по email
          </label>
          <button type="submit" className="btn btn-ghost" disabled={busy}>
            {busy ? "Се зачувува..." : "Зачувај потсетник"}
          </button>
        </form>
      )}
      {!share.emailEnabled && !readOnly ? (
        <p style={{ margin: 0, fontSize: "var(--fs-md)", color: "var(--warn)" }}>
          Email не е вклучен - потсетете ги гостите рачно.
        </p>
      ) : null}
      {notice ? <p style={{ margin: 0, fontSize: "var(--fs-md)", color: "var(--ok)" }}>{notice}</p> : null}
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: "var(--fs-md)", color: "var(--bad)" }}>
          {error}
        </p>
      ) : null}

      {!readOnly && share.slug && toRemind.length > 0 ? (
        <details className="cg-remind">
          <summary>Прати рачно ({toRemind.length})</summary>
          <ul aria-label="Прати рачно" className="cg-remind-list">
            {toRemind.map((g) => (
              <li key={g.id}>
                <strong>{g.full_name}</strong>
                {manualLinks(g)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {!readOnly && failed.length > 0 ? (
        <div className="cg-remind-failed">
          <h3 style={{ margin: "6px 0 0", fontSize: "var(--fs-md)", fontWeight: 600 }}>Не пристигна до</h3>
          <ul aria-label="Не пристигна до" className="cg-remind-list">
            {failed.map((g) => (
              <li key={g.id}>
                <span>
                  <strong>{g.full_name}</strong>
                  <br />
                  <small style={{ color: "var(--muted)" }}>{g.email ? `Email: ${g.email}` : "Email: нема адреса"}</small>
                </span>
                {share.slug ? manualLinks(g) : null}
              </li>
            ))}
          </ul>
          <p style={{ margin: "6px 0 0", fontSize: "var(--fs-md)", color: "var(--muted)" }}>
            Ќе се обидеме повторно при следното праќање. Ако адресата не е точна, поправете ја во листата на гости или пратете рачно.
          </p>
        </div>
      ) : null}
    </section>
  );
}
