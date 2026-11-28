import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { searchReservations } from "@/lib/venue/venue-search";
import { SEARCH_MAX_LENGTH } from "@/lib/venue/search";
import { checkRateLimit, clientIp, rateLimitedResponse, RATE_LIMITS } from "@/lib/security/rate-limit";
import { todayIn } from "@/lib/date";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withRequestLog } from "@/lib/api/handler";

/** Резервации's search box (decision 7): `?q=` over every reservation — guest name, phone, date, hall. */
export async function GET(request: NextRequest) {
  return withRequestLog(request, async () => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const q = request.nextUrl.searchParams.get("q") ?? "";
    if (q.length > SEARCH_MAX_LENGTH * 2) return NextResponse.json({ error: "Пребарувањето е предолго." }, { status: 400 });
    const limited = await checkRateLimit(RATE_LIMITS.venueSearch, `${venueId}:${clientIp(request)}`);
    if (!limited.ok) return rateLimitedResponse(limited);
    try {
      return NextResponse.json(await searchReservations(venueId, q, todayIn(), supabase));
    } catch (err) {
      return errorResponse(err, "Пребарувањето не успеа.", request);
    }
  });
}
