import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { loadNotificationsView } from "@/lib/venue/notifications-view";
import { errorResponse, withPublic } from "@/lib/api/handler";

// Известувања with the managers' names ("what did Горан do"): manager only.
// The page itself is rendered without them. Same filters as the page's URL.
export const GET = withPublic(async ({ request }) => {
  const who = await requireManagerCaller(request);
  if (who instanceof NextResponse) return who;
  try {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return NextResponse.json(await loadNotificationsView(await createServerSupabaseClient(), who.venueId, params, { managerNames: true }));
  } catch (err) {
    return errorResponse(err, "Известувањата не можеа да се вчитаат.", request);
  }
});
