import "server-only";
import { cache } from "react";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * Which event an invitation slug belongs to: the raw answer of
 * `select event_id from event_invitations where public_slug = slug`.
 * One invitation page asks this six times (invitee, seat, greeting, RSVP
 * window, album, colour); cache() shares one read between them for that
 * request only. The caller keeps its own error handling: some throw `error`,
 * some treat it as "nothing". (`getInvitationBySlug` selects more columns and
 * does not use this.)
 */
export const lookupInvitationEvent = cache(async (slug: string) => {
  return createServiceRoleClient().from("event_invitations").select("event_id").eq("public_slug", slug).maybeSingle();
});
