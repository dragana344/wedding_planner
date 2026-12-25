import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";
import { PanelNotice } from "@/components/venue/shell/PanelNotice";
import { LOCKED_MESSAGE } from "@/lib/entitlements/features";

const UPGRADE = {
  couple: { text: "За надградба контактирајте го вашиот локал.", href: "/couple/packages", label: "Види пакети" },
  venue: { text: "За надградба контактирајте нè.", href: "/venue/support", label: "Пишете ни" },
};

type LockedNoticeProps = {
  audience: "couple" | "venue";
  /** Names the function where the page around the notice does not. */
  message?: string;
  /** false on a page that has nothing to read without the function. */
  readable?: boolean;
};

/**
 * Shown above a locked section's content (couple pages and the venue panel,
 * admin dashboard spec §4.4). Existing data stays visible, readable and
 * downloadable — the API refuses only adding and changing (POST/PUT/PATCH,
 * lib/api/handler.ts), so the banner says exactly that.
 */
export function LockedBanner({ audience, message = LOCKED_MESSAGE, readable = true }: LockedNoticeProps) {
  const upgrade = UPGRADE[audience];
  return (
    <div className="locked-notice">
      <PanelNotice
        action={
          <Link className="btn btn-ghost" href={upgrade.href}>
            {upgrade.label}
          </Link>
        }
      >
        <Icon name="lock" size="sm" /> <b>{message}</b>{" "}
        {readable ? "Постоечките податоци можете да ги гледате и преземате, но не можете да додавате нови ниту да ги менувате. " : null}
        {upgrade.text}
      </PanelNotice>
    </div>
  );
}

/**
 * A locked section's page (group A task 2: a downgrade never hides data).
 * The content stays fully readable — not blurred, reachable by keyboard and
 * screen readers — under a LockedBanner; writes are refused by the API's
 * feature gate. A page whose data must not reach a locked account at all
 * checks the feature on the server and renders nothing (e.g. venue reports).
 */
export function LockedContent({ children, ...notice }: LockedNoticeProps & { children: React.ReactNode }) {
  return (
    <>
      <LockedBanner {...notice} />
      {children}
    </>
  );
}
