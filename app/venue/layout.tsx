import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getVenueAccess } from "@/lib/venue/venue-access";
import { getVenueFeatures } from "@/lib/entitlements/server";
import { FEATURE_KEYS } from "@/lib/entitlements/features";
import { BlockedScreen } from "@/components/venue/BlockedScreen";
import { BlockedSupport } from "@/components/venue/BlockedSupport";
import { listVenueSupportTickets } from "@/lib/venue/support";
import { PanelShell } from "@/components/venue/shell/PanelShell";
import { getVenueBranding } from "@/lib/venue/branding";
import { listUnseenSections } from "@/lib/venue/unseen-changes";
import { listVenueNotifications } from "@/lib/venue/notifications";
import { countVenueUnreadCoupleTickets } from "@/lib/support/venue-couple-tickets";
import { errorFields, log } from "@/lib/log";
import { onboardingStep, termsUpdatePending, venueOwnerName } from "@/lib/venue/onboarding";
import { LEGAL_VERSION } from "@/lib/legal/facts";
import { sendLoginAlertsAfterResponse } from "@/lib/venue/login-alerts";
import { FirstLoginPassword } from "@/components/venue/onboarding/FirstLoginPassword";
import { TermsAcceptance } from "@/components/venue/onboarding/TermsAcceptance";
import "./panel.css";
// Before the phone files: on a phone their rules must win.
import "./venue-ui.css";
import "./mobile-venue.css";
import "./mobile-venue-dash.css";
import "./mobile-venue-res.css";
import "@/app/tablet.css";
import "@/app/phone.css";
import "@/app/panel-top.css";
import "@/app/side-menu.css";

// Private area: keep out of search engines (COMP-004).
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function VenueLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabaseClient();
  const access = await getVenueAccess(supabase);

  // Admin spec D8: a blocked venue's staff get BlockedScreen, not the panel
  // (and never /login — they *are* staff, just blocked). Group E decision 4:
  // the owner's data export and the support tickets stay there (the panel's
  // Поставки and Поддршка are out of reach). 0172: a scheduled deletion
  // still shows its date.
  if (access.status === "blocked") {
    // A failed lookup only hides the export form / the earlier tickets.
    // The earlier tickets are a manager's to read (VenueOwnTickets); only a
    // venue with no owner login gets them with the page.
    const [{ hasOwner, tickets }, unreadCoupleTickets] = await Promise.all([
      venueOwnerName(access.venueId).then(
        async (name) => ({
          hasOwner: name !== null,
          tickets:
            name !== null
              ? null
              : await listVenueSupportTickets(access.venueId).catch((err) => {
                  log("error", "blocked_venue_tickets_read_failed", { venue_id: access.venueId, ...errorFields(err) });
                  return [];
                }),
        }),
        () => ({ hasOwner: false, tickets: null }),
      ),
      countVenueUnreadCoupleTickets(access.venueId).catch(() => 0),
    ]);
    return (
      <BlockedScreen
        reason={access.reason}
        deletionScheduledFor={access.deletionScheduledFor}
        hasOwner={hasOwner}
        support={<BlockedSupport venueId={access.venueId} tickets={tickets} unreadCoupleTickets={unreadCoupleTickets} />}
      />
    );
  }
  if (access.status === "none") {
    redirect("/login");
  }

  // 0172: an admin-scheduled deletion (the banner asks the venue to download
  // its data before that date), and the accepted Terms version. A failed
  // read is logged; it only hides the banner and skips the terms screen.
  //
  // First login of an admin-opened venue, then the Terms (lib/venue/onboarding.ts).
  // getUser, not the session's claims: the flag is cleared server-side and
  // the cookie's JWT would still carry it until the next refresh. Only a
  // venue that never accepted the Terms gets the blocking screen; a newer
  // version is a banner (termsUpdatePending) so staff are never locked out.
  // The two reads don't depend on each other; they are settled and rethrown in
  // the old order (venue row first) so the same error wins.
  const [venueRowResult, userResult] = await Promise.allSettled([
    supabase
      .from("venues")
      .select("deletion_scheduled_for, terms_version")
      .eq("id", access.venue.id)
      .maybeSingle<{ deletion_scheduled_for: string | null; terms_version: string | null }>(),
    supabase.auth.getUser(),
  ]);
  if (venueRowResult.status === "rejected") throw venueRowResult.reason;
  if (userResult.status === "rejected") throw userResult.reason;
  const { data: venueRow, error: venueRowError } = venueRowResult.value;
  if (venueRowError) log("error", "venue_row_read_failed", { venue_id: access.venue.id, ...errorFields(venueRowError) });
  const {
    data: { user },
  } = userResult.value;
  const termsVersion = venueRowError ? LEGAL_VERSION : venueRow?.terms_version;
  const step = onboardingStep(user, termsVersion);
  if (step === "password") return <FirstLoginPassword />;
  if (step === "terms") return <TermsAcceptance venueName={access.venue.name} ownerName={(await venueOwnerName(access.venue.id)) ?? ""} />;

  // The venue id is only known once access resolves to "ok", so none of this
  // can run before getVenueAccess above (admin dashboard spec §4.4). It also
  // waits for the first-login screens, which show none of it. After that the
  // features -> branding chain and the three badges don't depend on each
  // other, so they run together. Each badge keeps its own fallback and log;
  // only the features chain can fail the layout.
  const venueId = access.venue.id;
  const [panel, eventsBadge, hasUnseenNotifications, supportBadge] = await Promise.all([
    (async () => {
      // Branding needs to know whether the plan includes it.
      const features = await getVenueFeatures(venueId);
      const lockedFeatures = FEATURE_KEYS.filter((k) => !features[k].enabled);
      const brand = await getVenueBranding(venueId, features.venue_branding.enabled);
      return { lockedFeatures, brand };
    })(),
    // Events with couple changes the venue hasn't seen; a failure here must not break the panel.
    listUnseenSections(venueId, supabase).then(
      (sections) => sections.size,
      (err) => {
        log("error", "venue_events_badge_failed", { venue_id: venueId, ...errorFields(err) });
        return 0;
      },
    ),
    // Same signal as Известувања's own page (a couple's or the venue's own
    // staff's changes the other side hasn't opened yet) — so Известувања gets
    // a visible marker in the sidebar instead of only showing up once opened.
    // A plain dot (not a count), matching the couple nav's own unseen-dot —
    // "something changed in some event" is the useful signal here, not a tally.
    listVenueNotifications(supabase, venueId).then(
      (notifications) => notifications.some((n) => n.unseen),
      (err) => {
        log("error", "venue_notifications_badge_failed", { venue_id: venueId, ...errorFields(err) });
        return false;
      },
    ),
    // Couples' support tickets with something new for the venue (decision 7,
    // 0206). A count only — the tickets themselves are manager only.
    countVenueUnreadCoupleTickets(venueId).then(
      (n) => n,
      (err) => {
        log("error", "venue_support_badge_failed", { venue_id: venueId, ...errorFields(err) });
        return 0;
      },
    ),
  ]);
  const { lockedFeatures, brand } = panel;
  // T0.3: a changed sign-in password or email, however it was changed, is emailed to the owner.
  sendLoginAlertsAfterResponse(venueId);

  return (
    <PanelShell
      venueName={access.venue.name}
      deletionScheduledFor={venueRow?.deletion_scheduled_for ?? null}
      termsUpdatePending={termsUpdatePending(termsVersion)}
      restriction={{ level: access.restriction ?? "none", reason: access.restrictionReason ?? null }}
      lockedFeatures={lockedFeatures}
      brand={brand}
      badges={{ "/venue/events": eventsBadge, "/venue/support": supportBadge }}
      dots={{ "/venue/notifications": hasUnseenNotifications }}
    >
      {children}
    </PanelShell>
  );
}
