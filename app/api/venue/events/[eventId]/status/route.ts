import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { updateEventStatus, EventNotFoundError } from "@/lib/venue/events";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, updateEventStatusBody, uuid } from "@/lib/api/schemas";
import { recordAudit } from "@/lib/audit";
import { withEventChanges } from "@/lib/venue/event-audit";

const MANAGER_REQUIRED_ERROR = "Потребна е најава како менаџер.";
const paramsSchema = z.object({ eventId: uuid });

// Decision 4: the status alone, for an event that has already ended (the
// full edit is closed then). Same manager check and audit as the full edit.
export const PATCH = withPublic(
  async ({ request, params, body }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const manager = await requireManagerElevation(request, venueId);
    if (!manager) return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
    try {
      const db = createServiceRoleClient();
      const { changes } = await withEventChanges(params.eventId, venueId, "status", db, () => updateEventStatus(params.eventId, venueId, body.status, db));
      await recordAudit({
        action: "event_updated", actorType: "staff", venueId, eventId: params.eventId, targetId: params.eventId,
        details: { changes }, managerName: manager.managerName,
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      if (err instanceof EventNotFoundError) return NextResponse.json({ error: err.message }, { status: 404 });
      return errorResponse(err, "Статусот не можеше да се зачува.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: updateEventStatusBody, params: paramsSchema, invalidBodyError: "Неважечки статус." },
);
