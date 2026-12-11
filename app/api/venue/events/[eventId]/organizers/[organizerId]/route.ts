import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { getEventById } from "@/lib/venue/events";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { removeOrganizerForVenue, resetOrganizerPasswordForVenue } from "@/lib/couple/organizers";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, regenerateEventPasswordBody, uuid } from "@/lib/api/schemas";
import { logSecurityEvent } from "@/lib/log";

const MANAGER_REQUIRED_ERROR = "Потребна е најава како менаџер.";
const paramsSchema = z.object({ eventId: uuid, organizerId: uuid });
const NOT_FOUND_ERROR = "Организаторот не е пронајден.";

// Venue-only organizer management (0217). The audit rows for these changes
// are written by DB triggers (0217), not here; this route only logs the
// security event. The venue (not the couple) does this so one organizer
// cannot lock the other out.
async function guard(request: Request, eventId: string): Promise<{ venueId: string; managerId: string; managerName: string | null } | NextResponse> {
  const supabase = await createServerSupabaseClient();
  const venueId = await getCurrentVenueId(supabase);
  if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
  const manager = await requireManagerElevation(request, venueId);
  if (!manager) return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
  // The helpers use the service-role client (no RLS), so the event must be
  // verified to belong to this venue here.
  const event = await getEventById(eventId, createServiceRoleClient());
  if (!event || event.venue_id !== venueId) {
    return NextResponse.json({ error: "Настанот не е пронајден." }, { status: 404 });
  }
  return { venueId, managerId: manager.managerId, managerName: manager.managerName ?? null };
}

export const PATCH = withPublic(
  async ({ request, params, body }) => {
    try {
      const g = await guard(request, params.eventId);
      if (g instanceof NextResponse) return g;
      const done = await resetOrganizerPasswordForVenue(params.eventId, params.organizerId, body.password, g.managerName);
      if (!done) return NextResponse.json({ error: NOT_FOUND_ERROR }, { status: 404 });
      logSecurityEvent("organizer_password_reset", { venue_id: g.venueId, event_id: params.eventId, organizer_id: params.organizerId, manager_id: g.managerId });
      return NextResponse.json({ ok: true });
    } catch (err) {
      return errorResponse(err, "Не успеа генерирањето на нова лозинка.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: regenerateEventPasswordBody, params: paramsSchema, invalidBodyError: "Невалидна лозинка." },
);

export const DELETE = withPublic(
  async ({ request, params }) => {
    try {
      const g = await guard(request, params.eventId);
      if (g instanceof NextResponse) return g;
      const done = await removeOrganizerForVenue(params.eventId, params.organizerId, g.managerName);
      if (!done) return NextResponse.json({ error: NOT_FOUND_ERROR }, { status: 404 });
      logSecurityEvent("organizer_removed", { venue_id: g.venueId, event_id: params.eventId, organizer_id: params.organizerId, manager_id: g.managerId });
      return NextResponse.json({ ok: true });
    } catch (err) {
      return errorResponse(err, "Не успеа отстранувањето.", request);
    }
  },
  { params: paramsSchema },
);
