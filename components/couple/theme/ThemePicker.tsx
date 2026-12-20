"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { jsonOrThrow } from "@/lib/couple/client-utils";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { EVENT_THEMES, defaultThemeIdFor, recolorsGold, getEventTheme, resolveEventTheme, themeCssVars, type EventTheme } from "@/lib/couple/event-theme";
import "./event-theme.css";

/**
 * "Боја на настанот": the couple picks one of the approved colours and the
 * whole panel (and the invitation and guest pages) takes its shade. A pick is
 * previewed live on the panel itself before it is saved, and "Откажи" puts the
 * saved colour back. Choosing the event type's standard saves "no pick" (null),
 * so an invitation keeps its template's own colours.
 */
export function ThemePicker({ eventType, savedThemeId }: { eventType: string; savedThemeId: string | null }) {
  const router = useRouter();
  const readOnly = useReadOnly();
  const standardId = defaultThemeIdFor(eventType);
  const initialId = resolveEventTheme(eventType, savedThemeId).id;
  // Local, so "Откажи" is right between a save and the layout's refresh.
  const [savedId, setSavedId] = useState<string>(initialId);
  // What is stored (null: no pick). A pick can equal the standard after the venue changes the event's type.
  const [savedPick, setSavedPick] = useState<string | null>(getEventTheme(savedThemeId)?.id ?? null);
  const [chosen, setChosen] = useState<string>(initialId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  // What the panel's root had before a live preview touched it, to put back.
  // The root is kept too: on unmount React has already cleared hostRef.
  const original = useRef<{ el: HTMLElement; vars: Record<string, string>; recolor: string | undefined } | null>(null);

  const theme = EVENT_THEMES.find((t) => t.id === chosen) ?? EVENT_THEMES[0];

  function paint(t: EventTheme) {
    const el = hostRef.current?.closest<HTMLElement>(".cs-themed");
    if (!el) return;
    const vars = themeCssVars(t);
    if (!original.current) {
      original.current = {
        el,
        vars: Object.fromEntries(Object.keys(vars).map((k) => [k, el.style.getPropertyValue(k)])),
        recolor: el.dataset.csRecolor,
      };
    }
    for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
    el.dataset.csRecolor = String(recolorsGold(t.id));
  }

  function restore() {
    if (!original.current) return;
    const { el, vars, recolor } = original.current;
    for (const [k, v] of Object.entries(vars)) {
      if (v) el.style.setProperty(k, v);
      else el.style.removeProperty(k);
    }
    if (recolor === undefined) delete el.dataset.csRecolor;
    else el.dataset.csRecolor = recolor;
    original.current = null;
  }

  // Leaving the page with an unsaved pick puts the saved colour back.
  useEffect(() => {
    return () => restore();
  }, []);

  function choose(t: EventTheme) {
    setChosen(t.id);
    setNotice(null);
    setError(null);
    paint(t);
  }

  function cancel() {
    restore();
    setChosen(savedId);
    setError(null);
    setNotice(null);
  }

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await jsonOrThrow(
        await fetch("/api/couple/theme", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ theme_id: picking }),
        }),
      );
      // The layout now reads the saved colour; what this page painted is the same.
      original.current = null;
      setSavedId(chosen);
      setSavedPick(picking);
      setNotice("Бојата е зачувана.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа зачувувањето на бојата.");
    } finally {
      setBusy(false);
    }
  }

  const picking = chosen === standardId ? null : chosen;
  const changed = chosen !== savedId || picking !== savedPick;

  // A radio group is one tab stop; the arrows move through it and pick.
  function onArrows(event: KeyboardEvent<HTMLDivElement>) {
    const step = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 0;
    if (!step || readOnly || busy) return;
    event.preventDefault();
    const index = EVENT_THEMES.findIndex((t) => t.id === chosen);
    const next = EVENT_THEMES[(index + step + EVENT_THEMES.length) % EVENT_THEMES.length];
    choose(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-theme-id="${next.id}"]`)?.focus();
  }

  return (
    <section ref={hostRef} className="cs-card set-row" aria-labelledby="ct-title" data-testid="theme-picker">
      <div className="set-head">
        <h3 id="ct-title" className="panel-t">
          Боја на настанот
        </h3>
        <p className="set-note">Изберете една боја: целиот изглед, поканата и страницата на гостите ја добиваат нејзината нијанса.</p>
      </div>

      <div className="set-body ct-picker">
      <div className="ct-swatches" role="radiogroup" aria-label="Боја на настанот" onKeyDown={onArrows}>
        {EVENT_THEMES.map((t) => (
          <div key={t.id} role="presentation">
            <button
              type="button"
              role="radio"
              aria-checked={chosen === t.id}
              tabIndex={chosen === t.id ? 0 : -1}
              className="ct-swatch"
              data-theme-id={t.id}
              disabled={readOnly || busy}
              onClick={() => choose(t)}
            >
              <span className="ct-dots" aria-hidden="true">
                <i style={{ background: t.gold }} />
                <i style={{ background: t.goldDark }} />
                <i style={{ background: t.goldTint }} />
              </span>
              <span>
                {t.name}
                {t.id === standardId ? <span className="ct-std">стандардна</span> : null}
              </span>
            </button>
          </div>
        ))}
      </div>

      <div
        className="ct-preview"
        aria-label="Преглед на бојата"
        data-testid="theme-preview"
        data-preview-theme={theme.id}
        style={
          {
            "--pv-canvas": theme.canvas,
            "--pv-card": theme.card,
            "--pv-line": theme.line,
            "--pv-ink": theme.ink,
            "--pv-muted": theme.muted,
            "--pv-gold-dark": theme.goldDark,
            "--pv-tint": theme.goldTint,
            "--pv-btn-from": theme.btnFrom,
            "--pv-btn-to": theme.btnTo,
            "--pv-on-btn": theme.onBtn,
          } as React.CSSProperties
        }
      >
        <div className="ct-preview-card">
          <p className="ct-preview-eyebrow">Преглед</p>
          <p className="ct-preview-title">{theme.name}</p>
          <p className="ct-preview-text">Вака ќе изгледаат картичките, насловите и копчињата.</p>
          <div className="ct-preview-row">
            <span className="ct-preview-chip">Потврдено</span>
            <span className="ct-preview-btn">Зачувај</span>
          </div>
        </div>
      </div>

      <div className="ct-actions">
        <button type="button" className="cs-btn cs-btn-primary" onClick={save} disabled={readOnly || busy || !changed}>
          {busy ? "Се зачувува…" : "Зачувај боја"}
        </button>
        <button type="button" className="cs-btn" onClick={cancel} disabled={busy || !changed}>
          Откажи
        </button>
        <span role="status" aria-live="polite" className="ct-hint">
          {notice}
        </span>
      </div>
      {error ? (
        <p role="alert" style={{ margin: 0, color: "#b91c1c", fontSize: "var(--fs-md)" }}>
          {error}
        </p>
      ) : null}
      </div>
    </section>
  );
}
