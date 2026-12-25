"use client";

import { useState } from "react";
import { GuestWindow } from "@/components/couple/guests/GuestWindow";

const TITLE = "Како да добиете линк од Google Maps";

const STEPS = [
  "Отворете ја локацијата на Google Maps.",
  "Притиснете Share (Сподели).",
  "Изберете Copy link (Копирај линк).",
  "Залепете го линкот во ова поле.",
];

/** Small drawn illustration per step (inline SVG, no external images). */
function StepArt({ i }: { i: number }) {
  const common = { width: 44, height: 44, viewBox: "0 0 44 44", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  if (i === 0)
    return (
      <svg {...common}>
        <path d="M22 38s-11-9.4-11-18a11 11 0 0 1 22 0c0 8.6-11 18-11 18z" />
        <circle cx="22" cy="20" r="4" />
      </svg>
    );
  if (i === 1)
    return (
      <svg {...common}>
        <circle cx="12" cy="22" r="4" />
        <circle cx="32" cy="11" r="4" />
        <circle cx="32" cy="33" r="4" />
        <path d="M16 20l12-7M16 24l12 7" />
      </svg>
    );
  if (i === 2)
    return (
      <svg {...common}>
        <rect x="14" y="14" width="20" height="22" rx="3" />
        <path d="M10 30V10a2 2 0 0 1 2-2h16" />
      </svg>
    );
  return (
    <svg {...common}>
      <rect x="6" y="14" width="32" height="16" rx="4" />
      <path d="M12 22h10" />
      <path d="M27 18v8" />
    </svg>
  );
}

/** The "(i)" button next to the Google Maps link field and the window with the numbered how-to. */
export function MapLinkHelp() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <>
      <button type="button" className="st-info" aria-label={TITLE} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        i
      </button>
      {open ? (
        <GuestWindow title={TITLE} size="s" onClose={close}>
          <ol className="st-howto">
            {STEPS.map((s, i) => (
              <li key={s}>
                <span className="st-howto-n">{i + 1}</span>
                <span className="st-howto-art">
                  <StepArt i={i} />
                </span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <button type="button" className="btn btn-gold st-howto-ok" onClick={close}>
            Разбрав
          </button>
        </GuestWindow>
      ) : null}
    </>
  );
}
