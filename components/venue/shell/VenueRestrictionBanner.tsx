import Link from "next/link";
import { DEFAULT_WARNING_MESSAGE, VENUE_READ_ONLY_MESSAGE } from "@/lib/venue/restriction";

/** The venue's support page, where staff write to the team. */
export const VENUE_SUPPORT_HREF = "/venue/support";

/**
 * Group E decision 4: the level the platform admin set for this venue, above
 * every venue page. A warning shows the admin's reason (or the default
 * text); read-only says changes are refused, with the reason under it.
 */
export function VenueRestrictionBanner({ level, reason }: { level: "none" | "warning" | "read_only" | undefined; reason?: string | null }) {
  if (level !== "warning" && level !== "read_only") return null;
  const text = level === "warning" ? reason?.trim() || DEFAULT_WARNING_MESSAGE : VENUE_READ_ONLY_MESSAGE;
  const detail = level === "read_only" ? reason?.trim() || null : null;
  return (
    <div
      role="alert"
      className="panel s1-locked-banner"
      style={{
        margin: "0 0 16px",
        padding: "12px 16px",
        borderLeft: `4px solid ${level === "read_only" ? "var(--bad)" : "var(--gold)"}`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        flexWrap: "wrap",
      }}
    >
      <span>
        <b>{text}</b>
        {detail ? <span className="muted"> {detail}</span> : null}
      </span>
      <Link className="btn btn-ghost" href={VENUE_SUPPORT_HREF}>
        Пишете ни
      </Link>
    </div>
  );
}
