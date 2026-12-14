import "server-only";
import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { REQUEST_ID_HEADER, errorFields, log } from "@/lib/log";
import { VENUE_READ_ONLY_MESSAGE, isGatedVenueWrite } from "@/lib/venue/restriction";

/**
 * Decision 4: a read-only venue's staff can look and export, but every
 * change through /api/venue is refused here, before the route runs (called
 * from lib/api/handler.ts for every withPublic route). The level is read for
 * the signed-in user (my_venue_restriction, 0205), so a request without a
 * session passes on to the route's own 401 (0208: anon may not call it, so
 * its 42501 means "no session"). Any other failed lookup refuses the change
 * rather than let it through unchecked.
 */
export async function venueReadOnlyRefusal(request: Request): Promise<NextResponse | null> {
  if (!isGatedVenueWrite(new URL(request.url).pathname, request.method)) return null;
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("my_venue_restriction");
  if (error && (error as { code?: string }).code === "42501") return null;
  if (error) {
    log("error", "venue_restriction_lookup_failed", { request_id: request.headers.get(REQUEST_ID_HEADER) ?? undefined, ...errorFields(error) });
    return NextResponse.json({ error: "Акцијата не успеа. Обидете се повторно." }, { status: 503 });
  }
  if (data === "read_only") return NextResponse.json({ error: VENUE_READ_ONLY_MESSAGE }, { status: 403 });
  return null;
}
