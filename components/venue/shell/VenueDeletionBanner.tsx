import Link from "next/link";
import { PanelNotice } from "./PanelNotice";
import { formatVenueDatePadded } from "@/lib/date";

/** Settings → "Податоци и приватност", where the owner downloads the venue's data. */
export const VENUE_DATA_EXPORT_HREF = "/venue/settings#podatoci";

/**
 * 0172: the platform admin scheduled this venue's deletion. Shown above every
 * venue page until the cron deletes the venue (or the admin cancels it).
 */
export function VenueDeletionBanner({ scheduledFor }: { scheduledFor: string | null | undefined }) {
  if (!scheduledFor) return null;
  return (
    <PanelNotice
      role="alert"
      tone="bad"
      action={
        <Link className="btn btn-ghost" href={VENUE_DATA_EXPORT_HREF}>
          Преземи ги податоците
        </Link>
      }
    >
      Сметката на локалот ќе биде избришана на <b>{formatVenueDatePadded(scheduledFor)}</b>. Преземете ги вашите податоци
      пред тоа.
    </PanelNotice>
  );
}
