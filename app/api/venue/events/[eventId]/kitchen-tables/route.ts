import { NextResponse } from "next/server";
import { z } from "zod";
import { withPublic } from "@/lib/api/handler";
import { uuid } from "@/lib/api/schemas";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { requireStaffForEvent } from "@/lib/venue/event-guard";
import { kitchenTablesForEvent } from "@/lib/venue/kitchen-tables";

// The restaurant's table-by-table view of one event: seats, menus and nameless
// allergy lines only (0210). Any signed-in staff member of the event's venue
// reads it, with their own client — the database function itself checks the
// venue and returns no guest names or ids.
export const dynamic = "force-dynamic";

export const GET = withPublic(
  async ({ request, params }) => {
    const guard = await requireStaffForEvent(request, params.eventId);
    if (guard instanceof NextResponse) return guard;
    const view = await kitchenTablesForEvent(await createServerSupabaseClient(), params.eventId);
    return NextResponse.json({ view }, { headers: { "cache-control": "private, no-store" } });
  },
  { params: z.object({ eventId: uuid }), fallbackError: "Распоредот по маса не можеше да се вчита." },
);
