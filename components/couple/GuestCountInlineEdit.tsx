"use client";

import { useEffect, useRef, useState } from "react";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { Icon } from "@/components/venue/shell/Icon";

export const ESTIMATE_INVALID_ERROR = "Внесете цел број (0 или повеќе).";

/** The couple's typed estimate of the guest count ("Проценка"): click → number
 * input; Enter or ✓ saves, Esc or ✕ cancels. Leaving the field does not save
 * (0181: a half-typed number used to be saved on blur), and anything but a
 * whole number ≥ 0 is refused with a message. */
export function GuestCountInlineEdit({ initialValue, initialUpdatedAt = null }: { initialValue: number | null; initialUpdatedAt?: string | null }) {
  const readOnly = useReadOnly();
  // The version of the estimate this screen last saw (0225); sent with a save so a change made by someone else in between is refused.
  const versionRef = useRef<string | null>(initialUpdatedAt);
  const [conflict, setConflict] = useState<{ current: number | null; updated_at: string | null } | null>(null);
  const [guests, setGuests] = useState(initialValue);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialValue !== null ? String(initialValue) : "");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  function cancel() {
    setEditing(false);
    setError(null);
    setConflict(null);
  }

  /** "Задржи го моето": the typed number is saved on top of their version. */
  function keepMine() {
    if (!conflict) return;
    versionRef.current = conflict.updated_at;
    setConflict(null);
    void save();
  }

  /** "Земи ја нивната": the typed number is dropped, their estimate is shown. */
  function takeTheirs() {
    if (!conflict) return;
    versionRef.current = conflict.updated_at;
    setGuests(conflict.current);
    setDraft(conflict.current !== null ? String(conflict.current) : "");
    setConflict(null);
    setEditing(false);
  }

  async function save() {
    if (busy) return;
    const trimmed = draft.trim();
    const value = trimmed === "" ? null : Number(trimmed);
    if (value !== null && (!Number.isInteger(value) || value < 0)) {
      setError(ESTIMATE_INVALID_ERROR);
      return;
    }
    setError(null);
    if (value === guests) {
      setEditing(false);
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/couple/guest-count", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guest_count_estimate: value, ...(versionRef.current ? { updated_at: versionRef.current } : {}) }),
      });
      if (response.status === 409) {
        // Someone else changed the estimate: keep what was typed, show theirs.
        const { current } = await response.json();
        setConflict({ current: current?.guest_count_estimate ?? null, updated_at: current?.updated_at ?? null });
        return;
      }
      if (!response.ok) {
        const { error: message } = await response.json();
        throw new Error(message ?? "Не успеа зачувувањето на бројот на гости.");
      }
      const saved = await response.json().catch(() => null);
      if (saved?.updated_at) versionRef.current = saved.updated_at;
      setGuests(value);
      setEditing(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
    } catch (err) {
      setEditing(false);
      setError(err instanceof Error ? err.message : "Не успеа зачувувањето на бројот на гости.");
    } finally {
      setBusy(false);
    }
  }

  if (readOnly) return guests !== null ? <span>Проценка: {guests}</span> : null;

  if (editing) {
    return (
      <>
        <input
          ref={inputRef}
          type="number"
          min={0}
          step={1}
          value={draft}
          aria-label="Проценка на бројот на гости"
          className="guests-input"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void save();
            }
            if (e.key === "Escape") cancel();
          }}
        />
        <button type="button" className="guests-edit" aria-label="Зачувај проценка" disabled={busy} onClick={() => void save()}>
          ✓
        </button>
        <button type="button" className="guests-edit" aria-label="Откажи" disabled={busy} onClick={cancel}>
          ✕
        </button>
        {error ? (
          <span role="alert" className="event-hero__error">
            {error}
          </span>
        ) : null}
        {conflict ? (
          <span role="alert" className="event-hero__error">
            Некој друг го измени ова во меѓувреме. Сега е: <b>{conflict.current !== null ? conflict.current : "нема проценка"}</b>. Вашиот број не е зачуван.{" "}
            <button type="button" className="guests-edit" onClick={keepMine}>
              Задржи го моето
            </button>{" "}
            <button type="button" className="guests-edit" onClick={takeTheirs}>
              Земи ја нивната
            </button>
          </span>
        ) : null}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        className="guests-edit"
        aria-label="Промени проценка на гости"
        onClick={() => {
          setDraft(guests !== null ? String(guests) : "");
          setError(null);
          setEditing(true);
        }}
      >
        {guests !== null ? `Проценка: ${guests}` : "Додајте проценка на гости"} <Icon name="edit" size="sm" className="guests-edit__pencil" />
      </button>
      {saved ? <span className="saved-tick is-visible">Зачувано</span> : null}
      {error ? <span className="event-hero__error">{error}</span> : null}
    </>
  );
}
