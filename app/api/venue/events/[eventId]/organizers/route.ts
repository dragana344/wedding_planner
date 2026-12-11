import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { getEventById } from "@/lib/venue/events";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { createOrganizer, getSharedLoginState, listOrganizers } from "@/lib/couple/organizers";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, organizerCreateBody, uuid } from "@/lib/api/schemas";
import { logSecurityEvent } from "@/lib/log";

const MANAGER_REQUIRED_ERROR = "Потребна е најава како менаџер.";
const paramsSchema = z.object({ eventId: uuid });

// 0217: the couple's (up to two) organizers with their own logins. Contact
// details are personal, so a manager reads them; the venue manages the
// organizers (the couple cannot remove one or reset the other's password).
export const GET = withPublic(
  async ({ request, params }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const manager = await requireManagerElevation(request, venueId);
    if (!manager) return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
    try {
      // listOrganizers uses the service-role client, which skips RLS, so the
      // event must be verified to belong to this venue here.
      const event = await getEventById(params.eventId, createServiceRoleClient());
      if (!event || event.venue_id !== venueId) {
        return NextResponse.json({ error: "Настанот не е пронајден." }, { status: 404 });
      }
      const [organizers, shared] = await Promise.all([listOrganizers(params.eventId), getSharedLoginState(params.eventId)]);
      return NextResponse.json({ organizers, shared });
    } catch (err) {
      return errorResponse(err, "Организаторите не можеа да се вчитаат.", request);
    }
  },
  { params: paramsSchema },
);

// The venue adds an organizer (max two, enforced by the DB). The DB audits a
// venue-created row as staff, under the manager's name.
export const POST = withPublic(
  async ({ request, params, body }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const manager = await requireManagerElevation(request, venueId);
    if (!manager) return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
    try {
      const event = await getEventById(params.eventId, createServiceRoleClient());
      if (!event || event.venue_id !== venueId) {
        return NextResponse.json({ error: "Настанот не е пронајден." }, { status: 404 });
      }
      const organizer = await createOrganizer(params.eventId, body, manager.managerName ?? null);
      logSecurityEvent("organizer_created", { venue_id: venueId, event_id: params.eventId, organizer_id: organizer.id, manager_id: manager.managerId });
      return NextResponse.json({ organizer }, { status: 201 });
    } catch (err) {
      return errorResponse(err, "Организаторот не можеше да се додаде.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: organizerCreateBody, params: paramsSchema, invalidBodyError: "Проверете ги внесените податоци." },
);
