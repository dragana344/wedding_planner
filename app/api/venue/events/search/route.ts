import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { searchEvents } from "@/lib/venue/venue-search";
import { SEARCH_MAX_LENGTH } from "@/lib/venue/search";
import { checkRateLimit, clientIp, rateLimitedResponse, RATE_LIMITS } from "@/lib/security/rate-limit";
import { todayIn } from "@/lib/date";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withRequestLog } from "@/lib/api/handler";

/**
 * Настани's search box (decision 7): `?q=` over every event of the venue —
 * couple name, hall, date, and the couple's phone while a manager is logged
 * in (0117: the phone is manager-only, so only then does the search run on
 * the service-role client with the phone included).
 */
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
      const manager = await requireManagerElevation(request, venueId);
      const result = manager
        ? await searchEvents(venueId, q, todayIn(), createServiceRoleClient(), { canSearchPhone: true })
        : await searchEvents(venueId, q, todayIn(), supabase);
      return NextResponse.json(result);
    } catch (err) {
      return errorResponse(err, "Пребарувањето не успеа.", request);
    }
  });
}
