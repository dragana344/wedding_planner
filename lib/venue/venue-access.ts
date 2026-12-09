import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { CurrentVenue } from "@/lib/venue/current-venue";
import type { RestrictionLevel } from "@/lib/venue/restriction";

export type VenueAccess =
  | { status: "none" }
  /** deletionScheduledFor: an admin-scheduled deletion (0172) — BlockedScreen still shows it. */
  | { status: "blocked"; reason: string | null; venueId: string; deletionScheduledFor: string | null }
  /**
   * restriction (0205, group E decision 4): a warning or read-only level the
   * admin set, with the reason the venue sees; "none" otherwise.
   */
  | { status: "ok"; venue: CurrentVenue; restriction?: Exclude<RestrictionLevel, "blocked">; restrictionReason?: string | null };

type VenueEmbed = { name: string; restriction: string; restriction_reason: string | null };
type StaffRow = { venue_id: string; venues: VenueEmbed | VenueEmbed[] | null };

/**
 * Resolves the signed-in staff member's venue access for the venue panel
 * layout (app/venue/layout.tsx) — the one place that must tell a *blocked*
 * venue's staff (BlockedScreen) apart from someone who isn't staff at all.
 *
 * Server-only (service-role client): distinct from the client-safe
 * lib/venue/current-venue.ts, which every other venue page (including a
 * "use client" one) calls for just an id/name and must never pull in
 * "server-only".
 *
 * `venue_staff`'s own SELECT policy has no block check, while `venues`'
 * policy (`is_venue_staff_for`, migrations 0048/0205) requires a venue that
 * is not blocked (`restriction <> 'blocked'`). So for a blocked venue the staff row is visible but
 * the embedded `venues(...)` comes back null.
 *
 * So: no staff row → "none". A staff row with a null `venues` embed →
 * blocked; only then is a second, service-role round trip spent to read the
 * block reason (RLS would just hide it again).
 */
export const getVenueAccess = cache(
  async (supabase: SupabaseClient): Promise<VenueAccess> => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { status: "none" };

    const { data: staffRow } = await supabase
      .from("venue_staff")
      .select("venue_id, venues(name, restriction, restriction_reason)")
      .eq("user_id", user.id)
      .maybeSingle<StaffRow>();
    if (!staffRow) return { status: "none" };

    const venue = Array.isArray(staffRow.venues) ? staffRow.venues[0] : staffRow.venues;
    if (venue) {
      const restriction = venue.restriction === "warning" || venue.restriction === "read_only" ? venue.restriction : "none";
      return {
        status: "ok",
        venue: { id: staffRow.venue_id, name: venue.name },
        restriction,
        restrictionReason: restriction === "none" ? null : (venue.restriction_reason ?? null),
      };
    }

    const { data: venueRow, error } = await createServiceRoleClient()
      .from("venues")
      .select("restriction, restriction_reason, deletion_scheduled_for")
      .eq("id", staffRow.venue_id)
      .maybeSingle<{ restriction: string; restriction_reason: string | null; deletion_scheduled_for: string | null }>();
    // Defensive: the embed above was only ever null because RLS hid a
    // blocked venue (see the doc comment). If the service-role read
    // disagrees — a race with an unblock, or an unexpected error — fail to
    // "none" (redirect to /login) rather than invent a venue name we don't
    // have or grant the panel on an unverified state.
    if (error || venueRow?.restriction !== "blocked") return { status: "none" };
    return {
      status: "blocked",
      reason: venueRow.restriction_reason ?? null,
      venueId: staffRow.venue_id,
      deletionScheduledFor: venueRow.deletion_scheduled_for ?? null,
    };
  }
);

/**
 * The signed-in staff member's venue id at every restriction level, blocked
 * included — for what a blocked venue keeps (decision 4: support tickets).
 * Everything else uses getCurrentVenueId, which a block hides.
 */
export async function getStaffVenueIdAnyLevel(supabase: SupabaseClient): Promise<string | null> {
  const access = await getVenueAccess(supabase);
  if (access.status === "ok") return access.venue.id;
  if (access.status === "blocked") return access.venueId;
  return null;
}
