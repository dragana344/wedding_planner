import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { getEventById } from "@/lib/venue/events";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { setSharedLoginRetiredForVenue } from "@/lib/couple/organizers";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, uuid } from "@/lib/api/schemas";
import { logSecurityEvent } from "@/lib/log";

const MANAGER_REQUIRED_ERROR = "Потребна е најава како менаџер.";
const paramsSchema = z.object({ eventId: uuid });
const bodySchema = z.object({ retired: z.boolean() });

// 0220: the venue retires the couple's shared old login (needs at least one
// organizer, enforced by the DB) or brings it back. Audited by the DB under
// the manager's name.
export const POST = withPublic(
  async ({ request, params, body }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const manager = await requireManagerElevation(request, venueId);
    if (!manager) return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
    try {
      // The helper uses the service-role client (no RLS): verify the event is this venue's.
      const event = await getEventById(params.eventId, createServiceRoleClient());
      if (!event || event.venue_id !== venueId) {
        return NextResponse.json({ error: "Настанот не е пронајден." }, { status: 404 });
      }
      await setSharedLoginRetiredForVenue(params.eventId, body.retired, manager.managerName ?? null);
      logSecurityEvent(body.retired ? "shared_login_retired" : "shared_login_restored", { venue_id: venueId, event_id: params.eventId, manager_id: manager.managerId });
      return NextResponse.json({ ok: true });
    } catch (err) {
      return errorResponse(err, "Не успеа промената на заедничката најава.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: bodySchema, params: paramsSchema, invalidBodyError: "Невалидно барање." },
);
