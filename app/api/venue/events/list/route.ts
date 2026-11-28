import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { getEventDetail, listEventsPage } from "@/lib/venue/events";
import { EVENT_LIST_VIEWS, EVENT_PAGE_SIZE, viewQuery, type EventListView } from "@/lib/venue/event-windows";
import { todayIn } from "@/lib/date";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withRequestLog } from "@/lib/api/handler";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OFFSET = 100_000;

/**
 * Настани, one page at a time (decision 1): `?view=upcoming|today|week|month|past&offset=N`
 * gives EVENT_PAGE_SIZE events of that view and whether more follow; `?id=`
 * gives one event (a search hit or a deep link outside the loaded pages).
 * The staff session's own client: no contacts or money (0117).
 */
export async function GET(request: NextRequest) {
  return withRequestLog(request, async () => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const params = request.nextUrl.searchParams;
    const id = params.get("id");
    const view = (params.get("view") ?? "upcoming") as EventListView;
    const offset = Number(params.get("offset") ?? 0);
    if (id !== null ? !UUID.test(id) : !EVENT_LIST_VIEWS.includes(view) || !Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET) {
      return NextResponse.json({ error: "Неважечко барање." }, { status: 400 });
    }
    try {
      if (id !== null) {
        const event = await getEventDetail(venueId, id, supabase);
        return NextResponse.json({ events: event ? [event] : [], hasMore: false });
      }
      const today = todayIn();
      const page = await listEventsPage(venueId, { ...viewQuery(view, today), offset, limit: EVENT_PAGE_SIZE }, supabase);
      return NextResponse.json({ ...page, today });
    } catch (err) {
      return errorResponse(err, "Настаните не можеа да се вчитаат.", request);
    }
  });
}
