import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { updateEventContactInfo, EventNotFoundError } from "@/lib/venue/events";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, updateEventContactBody, uuid } from "@/lib/api/schemas";
import { recordAudit } from "@/lib/audit";
import { withEventChanges } from "@/lib/venue/event-audit";

const MANAGER_REQUIRED_ERROR = "Потребна е најава како менаџер.";
const paramsSchema = z.object({ eventId: uuid });

export const PATCH = withPublic(
  async ({ request, params, body }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const manager = await requireManagerElevation(request, venueId);
    if (!manager) return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
    try {
      // The elevation check above is the real authorization now; RLS limits
      // the signed-in staff session's own writes to a few unguarded columns
      // (migration 0096), so the actual write uses the service-role client
      // — which bypasses RLS entirely, so venueId is checked explicitly.
      const db = createServiceRoleClient();
      const { changes } = await withEventChanges(params.eventId, venueId, "contact", db, () => updateEventContactInfo(params.eventId, venueId, body, db));
      // Never the new email/phone itself — same "no personal data in the log" rule as every other audit entry.
      await recordAudit({
        action: "event_contact_updated", actorType: "staff", venueId, eventId: params.eventId, targetId: params.eventId,
        details: { changes }, managerName: manager.managerName,
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      if (err instanceof EventNotFoundError) return NextResponse.json({ error: err.message }, { status: 404 });
      return errorResponse(err, "Контактот не можеше да се зачува.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: updateEventContactBody, params: paramsSchema, invalidBodyError: "Неважечки контакт податоци." },
);
