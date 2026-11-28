import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { checkSpace } from "@/lib/venue/space";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, spaceCheckBody } from "@/lib/api/schemas";

/**
 * The space rule (decision 3, 0186) asked before saving: `{ conflict }` is
 * the message naming what is in the way, or null. Only a hint for the form;
 * the database refuses the save itself when there is no space.
 */
export const POST = withPublic(
  async ({ request, body }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    try {
      return NextResponse.json({ conflict: await checkSpace(venueId, body, supabase) });
    } catch (err) {
      return errorResponse(err, "Проверката не успеа.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: spaceCheckBody, invalidBodyError: "Неважечко барање." },
);
