import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { getEventCounts } from "@/lib/venue/events";
import { todayIn } from "@/lib/date";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withRequestLog } from "@/lib/api/handler";

/** Настани's tiles and filter-chip numbers, counted in the database (0185). */
export async function GET(request: NextRequest) {
  return withRequestLog(request, async () => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    try {
      const today = todayIn();
      return NextResponse.json({ counts: await getEventCounts(venueId, today, supabase), today });
    } catch (err) {
      return errorResponse(err, "Податоците не можеа да се вчитаат.", request);
    }
  });
}
