import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { listEventsInRange } from "@/lib/venue/events";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withRequestLog } from "@/lib/api/handler";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A month view plus its margins fits easily; longer asks are refused. */
const MAX_SPAN_DAYS = 100;

/** The calendar's visible days (`?from=&to=`, inclusive): every event on them. */
export async function GET(request: NextRequest) {
  return withRequestLog(request, async () => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const from = request.nextUrl.searchParams.get("from") ?? "";
    const to = request.nextUrl.searchParams.get("to") ?? "";
    const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || !(span >= 0 && span <= MAX_SPAN_DAYS)) {
      return NextResponse.json({ error: "Неважечко барање." }, { status: 400 });
    }
    try {
      return NextResponse.json({ events: await listEventsInRange(venueId, from, to, supabase) });
    } catch (err) {
      return errorResponse(err, "Настаните не можеа да се вчитаат.", request);
    }
  });
}
