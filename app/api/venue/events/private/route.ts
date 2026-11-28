import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { listEventPrivateDetails } from "@/lib/venue/events";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withRequestLog } from "@/lib/api/handler";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids per request: a screen asks only for the events it has open. */
const MAX_IDS = 100;

/**
 * The couple's contacts and each event's price/deposit for the Настани
 * screen — manager/owner only. Plain staff sessions can't read these columns
 * at all (migration 0117), so the page sends events without them and the
 * screen asks here once a manager has logged in: `?ids=a,b` for just those
 * events (what Настани sends), or every event without it.
 */
export async function GET(request: Request) {
  return withRequestLog(request, async () => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    if (!(await requireManagerElevation(request, venueId))) {
      return NextResponse.json({ error: "Потребна е најава како менаџер." }, { status: 403 });
    }
    const idsParam = new URL(request.url).searchParams.get("ids");
    const ids = idsParam === null ? undefined : [...new Set(idsParam.split(",").filter(Boolean))];
    if (ids && (ids.length > MAX_IDS || !ids.every((id) => UUID.test(id)))) {
      return NextResponse.json({ error: "Неважечко барање." }, { status: 400 });
    }
    try {
      return NextResponse.json({ events: await listEventPrivateDetails(venueId, createServiceRoleClient(), ids) });
    } catch (err) {
      return errorResponse(err, "Податоците не можеа да се вчитаат.", request);
    }
  });
}
