"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { jsonOrThrow } from "@/lib/couple/client-utils";
import { isoToSkopjeLocal, skopjeLocalToIso } from "@/lib/skopje-time";
import { TimeInput } from "@/components/shared/TimeInput";
import "./ReminderHeadsUp.css";

/** Mirrors lib/couple/reminders `ReminderNotice` (a server-only module). */
export interface ReminderNoticeView {
  kind: "heads_up" | "held" | "resend";
  sendAt: string;
  emailEnabled: boolean;
  /** For "resend": "date" = the event date moved after sending; "details" = other reminder details changed. Missing reads as "date". */
  reason?: "date" | "details";
}

/** How long the success message stays before the page is refreshed (the refresh removes the banner for good). */
const REFRESH_DELAY_MS = 2500;

/** "05.07.2027" and "10:00" on the Skopje clock. */
function skopjeParts(iso: string): { date: string; time: string } {
  const local = isoToSkopjeLocal(iso);
  return { date: `${local.slice(8, 10)}.${local.slice(5, 7)}.${local.slice(0, 4)}`, time: local.slice(11, 16) };
}

/**
 * Home-page banner about the guests' automatic reminder: shortly before it
 * goes out ("heads_up") the couple can move it, switch it off or leave it; when
 * the event date moved too close it is held back ("held") until they pick a
 * new time or leave it off. Doing nothing lets it go out as planned.
 */
export function ReminderHeadsUp({ notice }: { notice: ReminderNoticeView }) {
  const router = useRouter();
  const held = notice.kind === "held";
  const resend = notice.kind === "resend";
  // "held" and "resend" are both waiting on the couple's decision, not on a clock.
  const waiting = held || resend;
  const [picking, setPicking] = useState(false);
  const [when, setWhen] = useState(isoToSkopjeLocal(notice.sendAt));
  const [busy, setBusy] = useState(false);
  // Once an action succeeded the banner turns into this short message. The
  // server stops sending the notice, so the refresh would unmount us and the
  // message with it; it is therefore delayed a moment.
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    [],
  );

  async function run(request: () => Promise<Response>, success: string) {
    setBusy(true);
    setError(null);
    try {
      await jsonOrThrow(await request());
      setDone(success);
      setPicking(false);
      refreshTimer.current = setTimeout(() => router.refresh(), REFRESH_DELAY_MS);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа зачувувањето на потсетникот.");
    } finally {
      setBusy(false);
    }
  }

  const patch = (body: { send_at: string; enabled: boolean }) => () =>
    fetch("/api/couple/reminder", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  function move(e: React.FormEvent) {
    e.preventDefault();
    const iso = skopjeLocalToIso(when);
    const p = skopjeParts(iso);
    void run(patch({ send_at: iso, enabled: true }), `Потсетникот е поместен на ${p.date} во ${p.time}.`);
  }

  const sendNow = () =>
    void run(
      () => fetch("/api/couple/reminder/send-now", { method: "POST" }),
      "Потсетникот ќе се прати при следното праќање — најдоцна до утре.",
    );

  const current = skopjeParts(notice.sendAt);
  const details = resend && notice.reason === "details";
  const title = details
    ? "Податоците во потсетникот се променети откако беше испратен"
    : resend
    ? "Датумот е променет откако потсетникот беше испратен"
    : held
      ? "Потсетникот е на чекање — датумот на настанот е преблиску"
      : `Потсетникот до гостите се праќа на ${current.date} во ${current.time}`;
  const line = details
    ? "Да им се прати нов потсетник со ажурираните податоци?"
    : resend
    ? "Гостите го имаат стариот датум. Да им се прати нов потсетник?"
    : held
      ? "Не се праќа сам. Изберете ново време или оставете го исклучен."
      : "Ако не направите ништо, потсетникот ќе се прати сам.";

  if (done) {
    return (
      <section className="change-box rhu" style={{ marginBottom: 16 }}>
        <p role="status" className="change-box-note" style={{ margin: 0 }}>
          {done}
        </p>
      </section>
    );
  }

  return (
    <section className="change-box rhu" role="region" aria-label="Потсетник до гостите" style={{ marginBottom: 16 }}>
      <b className="change-box-label">{title}</b>
      <p className="rhu-line">{line}</p>
      {!notice.emailEnabled && !waiting ? (
        <p className="rhu-line">
          Email сè уште не е вклучен — потсетникот ќе излезе штом се вклучи; дотогаш потсетете ги гостите рачно.
        </p>
      ) : null}

      {picking ? (
        <form onSubmit={move} className="rhu-form">
          <span role="group" aria-label="Кога да се прати потсетникот" className="rhu-when">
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
              className="fld rhu-time"
              value={when.slice(11, 16)}
              onChange={(time) => setWhen(`${when.slice(0, 10)}T${time}`)}
              required
            />
          </span>
          <button type="submit" className="btn btn-gold" disabled={busy}>
            Зачувај
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setPicking(false)}>
            Откажи
          </button>
        </form>
      ) : (
        <div className="rhu-actions">
          <button type="button" className="btn btn-gold" disabled={busy} aria-expanded={false} onClick={() => setPicking(true)}>
            {waiting ? "Избери време" : "Помести"}
          </button>
          {waiting ? (
            <>
              <button type="button" className="btn btn-gold" disabled={busy} onClick={sendNow}>
                {resend ? "Прати нов потсетник" : "Прати сега"}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() =>
                  void run(
                    patch({ send_at: notice.sendAt, enabled: false }),
                    resend ? "Нов потсетник нема да се праќа." : "Потсетникот останува исклучен.",
                  )
                }
              >
                {resend ? "Не праќај" : "Остави исклучен"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => void run(patch({ send_at: notice.sendAt, enabled: false }), "Праќањето е исклучено.")}
              >
                Исклучи праќање
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => fetch("/api/couple/reminder/confirm", { method: "POST" }),
                    "Во ред, потсетникот се праќа како планирано.",
                  )
                }
              >
                Остави како што е
              </button>
            </>
          )}
        </div>
      )}

      {error ? (
        <p role="alert" className="rhu-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
