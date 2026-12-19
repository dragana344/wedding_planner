import "server-only";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getStaffVenueIdAnyLevel } from "@/lib/venue/venue-access";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { MANAGER_REQUIRED_ERROR } from "@/lib/venue/manager-caller";
import { venueOwnerName } from "@/lib/venue/onboarding";

const EXPIRED = "Сесијата истече. Најавете се повторно.";

/**
 * Who may read the venue's own tickets to the support team and answer them:
 * a manager. They are about payments and restrictions, and the venue's login
 * is shared by its staff. A venue with no owner login (an older one) has
 * nobody to sign in as a manager, so there the venue's own session does.
 * Writing a new ticket stays open to everyone signed in.
 */
export async function supportCaller(request: Request): Promise<{ ok: true; venueId: string } | { ok: false; error: string; status: 401 | 403 }> {
  const venueId = await getStaffVenueIdAnyLevel(await createServerSupabaseClient());
  if (!venueId) return { ok: false, error: EXPIRED, status: 401 };
  if (await requireManagerElevation(request, venueId)) return { ok: true, venueId };
  if ((await venueOwnerName(venueId)) === null) return { ok: true, venueId };
  return { ok: false, error: MANAGER_REQUIRED_ERROR, status: 403 };
}
