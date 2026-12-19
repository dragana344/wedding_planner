"use client";

import { useEffect, useState } from "react";
import { dayCountdown, type DayCountdown } from "@/lib/couple/invitation-program";

// Rendered only after mount — the server and client would otherwise disagree
// on the current second (SSR time vs. hydration time) and trip a hydration
// warning, same fix as PanelShell's live clock.
function useCountdown(targetMs: number) {
  const [remaining, setRemaining] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setRemaining(targetMs - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [targetMs]);
  return remaining === null ? null : Math.max(0, remaining);
}

export function CountdownTimer({
  targetMs,
  color,
  fontFamily,
  labels = { days: "дена", hours: "часа", minutes: "минути", seconds: "секунди" },
  unit = "vw",
}: {
  /** The moment in ms, a plain number: a new Date on each render would restart the interval. */
  targetMs: number;
  color: string;
  fontFamily?: string;
  /** "cqw" inside a preview box that is narrower than the window. */
  unit?: "vw" | "cqw";
  labels?: { days: string; hours: string; minutes: string; seconds: string };
}) {
  const remaining = useCountdown(targetMs);
  const days = remaining === null ? null : Math.floor(remaining / (1000 * 60 * 60 * 24));
  const hours = remaining === null ? null : Math.floor((remaining / (1000 * 60 * 60)) % 24);
  const minutes = remaining === null ? null : Math.floor((remaining / (1000 * 60)) % 60);
  const seconds = remaining === null ? null : Math.floor((remaining / 1000) % 60);
  const units: { value: number | null; label: string }[] = [
    { value: days, label: labels.days },
    { value: hours, label: labels.hours },
    { value: minutes, label: labels.minutes },
    { value: seconds, label: labels.seconds },
  ];

  return (
    <div style={{ display: "flex", gap: `clamp(6px, 2.5${unit}, 18px)`, justifyContent: "center", margin: "28px 0 0" }}>
      {units.map((u, i) => (
        <div key={u.label} style={{ textAlign: "center", display: "flex", alignItems: "center", gap: `clamp(6px, 2.5${unit}, 18px)` }}>
          <div>
            <div style={{ fontFamily, fontStyle: "italic", fontSize: `clamp(24px, 8${unit}, 32px)`, fontWeight: 500, color, lineHeight: 1, fontVariantNumeric: "tabular-nums lining-nums" }}>
              {u.value === null ? "--" : String(u.value).padStart(2, "0")}
            </div>
            <div style={{ fontFamily, fontSize: 11, letterSpacing: "0.1em", color, opacity: 0.75, marginTop: 4 }}>
              {u.label}
            </div>
          </div>
          {i < units.length - 1 ? <div style={{ color, opacity: 0.4, fontSize: 22 }}>:</div> : null}
        </div>
      ))}
    </div>
  );
}

export function formatMkDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  const months = [
    "јануари", "февруари", "март", "април", "мај", "јуни",
    "јули", "август", "септември", "октомври", "ноември", "декември",
  ];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

/** "сабота" for "2027-06-12". */
export function formatMkWeekday(iso: string): string {
  const days = ["недела", "понеделник", "вторник", "среда", "четврток", "петок", "сабота"];
  return days[new Date(`${iso}T00:00:00`).getDay()];
}

/**
 * A19: the countdown's last steps, "УТРЕ е денот!" and "ДЕНЕС е денот!", by
 * the Skopje calendar (after mount: no SSR clock). Before that the timer
 * below already counts the days.
 */
export function DayBanner({ eventDate, color, fontFamily }: { eventDate: string; color: string; fontFamily?: string }) {
  const [state, setState] = useState<DayCountdown | null>(null);
  useEffect(() => setState(dayCountdown(eventDate)), [eventDate]);
  if (!state || (state.kind !== "today" && state.kind !== "tomorrow")) return null;
  const text = state.kind === "today" ? "ДЕНЕС е денот!" : "УТРЕ е денот!";
  return <p style={{ fontFamily, fontStyle: "italic", fontSize: 24, color, margin: "28px 0 0" }}>{text}</p>;
}
