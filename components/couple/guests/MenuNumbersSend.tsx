"use client";

import { useCallback, useEffect, useState } from "react";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { diffMenuNumbers, estimateNote, NO_MEAL_LABEL, sentHeadcount, sentMenus, type AllergyNoteGuestGroup, type MenuNumbers, type MenuSubmission } from "@/lib/menu-numbers";
import { countOf } from "@/lib/plural";
import { formatVenueDateTime } from "@/lib/date";
import type { TimelineStage } from "@/lib/menu-timeline";
import { GuestWindow } from "@/components/couple/guests/GuestWindow";
import { SendOutcomeLine } from "@/components/couple/guests/InviteSend";

type State = {
  current: MenuNumbers;
  notDone: { id: string; full_name: string; people?: number }[];
  /** 0182: who answered so far, and the estimate prefilled for the rest. */
  answers?: { answeredGuests: number; answeredPeople: number; unansweredGuests: number; unansweredPeople: number };
  prefill?: Record<string, number>;
  /** Done, confirmed guests' allergy notes by menu — reference for the summary box below. */
  allergyNotes: AllergyNoteGuestGroup[];
  latest: MenuSubmission | null;
  changedSinceLatest: boolean;
  /** 0184: what moved per menu, a sent estimate's remaining part counted in (older servers: left out). */
  changesSinceLatest?: { name: string; from: number; to: number }[];
  /** Where the event stands on the final-numbers timeline. */
  stage?: TimelineStage;
  /** Whether the "send the final numbers" banner shows (late events skip it). */
  coupleReminder?: boolean;
};

/** "5.10.2026 9:05" style → "05.10.2026 09:05". */
function sentAtLabel(iso: string): string {
  const [date = "", time = ""] = formatVenueDateTime(iso, { time: true }).split(" ");
  const pad = (n: string) => n.padStart(2, "0");
  return `${date.split(".").map(pad).join(".")} ${time}`;
}

const signed = (n: number) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);
const guestsWord = (n: number) => (n === 1 ? "гостин" : "гости");
const withEstimate = (n: number, estimated: number) => (estimated > 0 ? `${n} (${estimateNote(estimated)})` : String(n));

/** "Одговориле: 120 гости (200 лица) · Без одговор: 12 гости" */
export function answersLine(a: NonNullable<State["answers"]>): string {
  return `Одговориле: ${a.answeredGuests} ${guestsWord(a.answeredGuests)} (${countOf(a.answeredPeople, "лице", "лица")}) · Без одговор: ${a.unansweredGuests} ${guestsWord(a.unansweredGuests)}`;
}

/** The main couple login sends the menu numbers to the venue; the stats prop changing re-reads them. */
export function MenuNumbersSend({ refreshKey }: { refreshKey?: unknown }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<State | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [allergySummary, setAllergySummary] = useState("");
  // The unanswered guests' part per menu, as typed (prefilled when the dialog opens).
  const [estimate, setEstimate] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/couple/menu-numbers");
      if (!res.ok) return;
      const data = (await res.json()) as State;
      if (Array.isArray(data?.current?.menus) && Array.isArray(data.notDone) && Array.isArray(data.allergyNotes)) setState(data);
    } catch {
      // Nothing to show without the numbers; the guest list works regardless.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/couple/menu-numbers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          allergy_summary: allergySummary.trim() || null,
          ...(needsEstimate ? { estimate: Object.fromEntries(Object.entries(estimate).map(([id, v]) => [id, Math.max(0, Math.floor(Number(v) || 0))])) } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Не успеа испраќањето на бројките.");
      setConfirming(false);
      setAllergySummary("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не успеа испраќањето на бројките.");
      // The refusal usually means the numbers moved on: show the current list.
      await load();
    } finally {
      setBusy(false);
    }
  }

  function openConfirm() {
    const prefill = state?.prefill ?? {};
    // Only prefilled while someone hasn't answered; one who stops being done
    // while the dialog is open leaves the fields empty (the send waits for them).
    setEstimate(state && state.notDone.length > 0 ? Object.fromEntries(state.current.menus.map((m) => [m.id, String(prefill[m.id] ?? 0)])) : {});
    setConfirming(true);
  }

  function close() {
    if (busy) return;
    setConfirming(false);
    setError(null);
  }

  const needsEstimate = (state?.notDone.length ?? 0) > 0;
  if (!state || state.current.menus.length === 0) return null;
  const { current, notDone, allergyNotes, latest, changedSinceLatest } = state;
  const estimateBad = needsEstimate && current.menus.some((m) => !/^\d+$/.test((estimate[m.id] ?? "").trim()));
  const estimated = (id: string) => (needsEstimate ? Number(estimate[id]) || 0 : 0);
  // What would go out: real counts plus the typed estimate, marked.
  const preview = { numbers: current, estimate: needsEstimate ? { menus: current.menus.map((m) => ({ id: m.id, name: m.name, count: estimated(m.id) })), total: current.menus.reduce((sum, m) => sum + estimated(m.id), 0) } : null };
  const previewEstimate = preview.estimate?.total ?? 0;
  // 25..16 days out with nothing sent: the venue is waiting for the numbers.
  const remind = !readOnly && !latest && state.coupleReminder === true;
  const changes = latest && changedSinceLatest ? (state.changesSinceLatest ?? diffMenuNumbers(latest.numbers, current)) : [];

  return (
    <div className="guests-summary-send">
      {remind ? <p role="status" className="guests-summary-menu"><b>Испратете ги бројките до салата</b></p> : null}
      {latest ? (
        <p className="guests-summary-menu">
          {`Испратено ${sentAtLabel(latest.sentAt)}: ${countOf(sentHeadcount(latest), "лице", "лица")}`}
          {latest.estimate ? ` (${estimateNote(latest.estimate.total)})` : ""}
        </p>
      ) : null}
      {changedSinceLatest ? (
        <p role="status" className="guests-summary-menu">
          <b>Променети по испраќањето - испратете повторно</b>
          {changes.length > 0 ? ` (${changes.map((c) => `${c.name} ${signed(c.to - c.from)}`).join(", ")})` : ""}
        </p>
      ) : null}
      {needsEstimate ? (
        <details className="guests-summary-wait">
          <summary>{`Без одговор: ${notDone.length}`}</summary>
          <p className="guests-summary-menu">{notDone.map((g) => g.full_name).join(", ")}</p>
        </details>
      ) : null}

      {!readOnly && (!latest || changedSinceLatest) ? (
        <button type="button" className="btn btn-gold" onClick={openConfirm}>
          {latest ? "Испрати повторно" : "Испрати бројки до салата"}
        </button>
      ) : null}
      {confirming ? (
        <GuestWindow title="Бројки до салата" note={<SendOutcomeLine outcome={error ? { ok: false, text: error } : null} />} size="s" onClose={close}>
          <div className="gw-nums">
            {needsEstimate ? (
              <div className="gw-est">
                <h3 className="gw-h">{`Проценка за ${notDone.length} без одговор`}</h3>
                {current.menus.map((m) => (
                  <label key={m.id} className="gw-row">
                    <span>{m.name}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      className="fld"
                      aria-label={`Проценка: ${m.name}`}
                      value={estimate[m.id] ?? ""}
                      onChange={(e) => setEstimate((prev) => ({ ...prev, [m.id]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
            ) : null}
            <div>
              <h3 className="gw-h">Се испраќа</h3>
              <dl className="gw-sum">
                {sentMenus(preview).map((m) => (
                  <div key={m.id}>
                    <dt>{m.name}</dt>
                    <dd>{withEstimate(m.count, m.estimated)}</dd>
                  </div>
                ))}
                {(current.noMeal ?? 0) > 0 ? (
                  <div>
                    <dt>{NO_MEAL_LABEL}</dt>
                    <dd>{current.noMeal}</dd>
                  </div>
                ) : null}
                <div className="gw-total">
                  <dt>Вкупно оброци</dt>
                  <dd>{withEstimate(current.total + previewEstimate, previewEstimate)}</dd>
                </div>
                <div className="gw-total">
                  <dt>Вкупно лица</dt>
                  <dd>{withEstimate(sentHeadcount(preview), previewEstimate)}</dd>
                </div>
              </dl>
            </div>
            {allergyNotes.length > 0 ? (
              <div>
                <h3 className="gw-h">Алергии кај гостите</h3>
                <ul className="gw-notes">
                  {allergyNotes.map((g) => (
                    <li key={g.menuId}>
                      <b>{g.menuName}:</b> {g.notes.map((n) => `${n.guestName} - ${n.text}`).join("; ")}
                    </li>
                  ))}
                </ul>
                <label className="cg-field">
                  <span className="lab-s">Белешка за салата (по желба)</span>
                  <textarea className="fld" rows={3} maxLength={2000} value={allergySummary} onChange={(e) => setAllergySummary(e.target.value)} />
                </label>
              </div>
            ) : null}
            <div className="gw-do">
              <button type="button" className="btn btn-gold" disabled={busy || estimateBad} onClick={() => void send()}>
                {busy ? "Се испраќа..." : "Потврди и испрати"}
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={close}>
                Откажи
              </button>
            </div>
          </div>
        </GuestWindow>
      ) : null}
    </div>
  );
}
