"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { setVenueRestriction } from "@/app/admin/(panel)/venues/actions";
import { DEFAULT_WARNING_MESSAGE, RESTRICTION_ANCHOR, RESTRICTION_LABELS, RESTRICTION_LEVELS, type RestrictionLevel } from "@/lib/venue/restriction";
import { formatVenueDatePadded } from "@/lib/date";

const HINTS: Record<RestrictionLevel, string> = {
  none: "Локалот работи нормално.",
  warning: `Банер на секоја страница на локалот („${DEFAULT_WARNING_MESSAGE}“ или вашата причина). Сè работи.`,
  read_only: "Вработените и паровите гледаат и преземаат, но не можат ништо да менуваат.",
  blocked: "Локалот гледа само порака, извоз на податоци и поддршка. Паровите не можат да се најават.",
};

// Read-only and blocked change what the venue and its couples can do: asked first.
const CONFIRM: Partial<Record<RestrictionLevel, string>> = {
  read_only: "Локалот и неговите парови нема да можат ништо да менуваат додека не го вратите. Продолжи?",
  blocked: "Локалот ќе го изгуби пристапот (остануваат извозот на податоци и поддршката), а паровите нема да можат да се најават. Продолжи?",
};

/**
 * Group E decision 4: the venue's restriction level and the reason the venue
 * sees. Guests' invitations, answers and album uploads keep working at every
 * level.
 */
export function VenueRestrictionPanel({
  venueId,
  level,
  reason,
  restrictedAt,
}: {
  venueId: string;
  level: RestrictionLevel;
  reason: string | null;
  restrictedAt: string | null;
}) {
  const router = useRouter();
  const [next, setNext] = useState<RestrictionLevel>(level);
  const [text, setText] = useState(reason ?? "");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const needsReason = next === "read_only" || next === "blocked";

  // The overview links here by #anchor. The page opens on its loading outline,
  // where the anchor does not exist yet, so the form scrolls itself into view.
  useEffect(() => {
    if (window.location.hash === `#${RESTRICTION_ANCHOR}`) document.getElementById(RESTRICTION_ANCHOR)?.scrollIntoView();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const question = next !== level ? CONFIRM[next] : undefined;
    if (question && !window.confirm(question)) return;
    setPending(true);
    setStatus(null);
    const result = await setVenueRestriction({ venueId, level: next, reason: next === "none" ? "" : text }).catch(() => ({
      ok: false as const,
      error: "Акцијата не успеа. Обидете се повторно.",
    }));
    setPending(false);
    if (result.ok) {
      setStatus({ text: "Зачувано.", error: false });
      // Lifted: the old reason is gone, so it is not offered again with the next restriction.
      if (next === "none") setText("");
      router.refresh();
    } else setStatus({ text: result.error, error: true });
  }

  return (
    <form id={RESTRICTION_ANCHOR} onSubmit={submit} style={{ padding: "0 20px 16px", scrollMarginTop: 80 }}>
      <p style={{ margin: "0 0 12px" }}>
        Сега: <b>{RESTRICTION_LABELS[level]}</b>
        {level !== "none" && restrictedAt ? <span className="muted"> од {formatVenueDatePadded(restrictedAt)}</span> : null}
        {level !== "none" && reason ? <span className="muted"> — {reason}</span> : null}
      </p>
      <fieldset style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
        <legend className="lab-s">Ниво на ограничување</legend>
        {RESTRICTION_LEVELS.map((l) => (
          <label key={l} style={{ display: "flex", gap: 8, alignItems: "baseline", margin: "6px 0" }}>
            <input type="radio" name="restriction-level" value={l} checked={next === l} onChange={() => setNext(l)} disabled={pending} />
            <span>
              <b>{RESTRICTION_LABELS[l]}</b> <span className="muted">{HINTS[l]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {next !== "none" ? (
        <div style={{ marginBottom: 12 }}>
          <label className="lab-s" htmlFor="restriction-reason">
            Причината ја гледа локалот{needsReason ? "" : " (по избор)"}
          </label>
          <input
            id="restriction-reason"
            className="fld"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={1000}
            required={needsReason}
            disabled={pending}
            placeholder={next === "warning" ? DEFAULT_WARNING_MESSAGE : undefined}
            style={{ width: "100%" }}
          />
        </div>
      ) : null}
      <button
        type="submit"
        className="btn btn-ghost"
        style={next === "blocked" || next === "read_only" ? { color: "var(--bad)" } : undefined}
        disabled={pending || (needsReason && !text.trim())}
      >
        Зачувај
      </button>
      {status ? (
        <span className="muted" style={{ color: status.error ? "var(--bad)" : undefined }}>
          {" "}
          {status.text}
        </span>
      ) : null}
    </form>
  );
}
