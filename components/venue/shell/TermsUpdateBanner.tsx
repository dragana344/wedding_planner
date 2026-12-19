import Link from "next/link";
import { PanelNotice } from "./PanelNotice";

/** The in-panel page where the owner accepts a newer version of the Terms. */
export const VENUE_TERMS_HREF = "/venue/terms";

/**
 * A newer LEGAL_VERSION than the one the venue accepted. Unlike the first
 * acceptance it never blocks the panel: staff keep working, and the owner
 * accepts from /venue/terms (lib/venue/onboarding.ts termsUpdatePending).
 */
export function TermsUpdateBanner({ pending, onTermsPage }: { pending: boolean | undefined; onTermsPage: boolean }) {
  if (!pending || onTermsPage) return null;
  return (
    <PanelNotice
      action={
        <Link className="btn btn-ghost" href={VENUE_TERMS_HREF}>
          Прочитај и прифати
        </Link>
      }
    >
      Условите за користење се ажурирани. Сопственикот треба да ги прифати.
    </PanelNotice>
  );
}
