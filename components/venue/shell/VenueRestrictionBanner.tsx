import Link from "next/link";
import { PanelNotice } from "./PanelNotice";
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
    <PanelNotice
      role="alert"
      tone={level === "read_only" ? "bad" : "info"}
      action={
        <Link className="btn btn-ghost" href={VENUE_SUPPORT_HREF}>
          Пишете ни
        </Link>
      }
    >
      <b>{text}</b>
      {detail ? <span className="muted"> {detail}</span> : null}
    </PanelNotice>
  );
}
