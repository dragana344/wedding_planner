import { NextResponse } from "next/server";
import { errorResponse, withCoupleEvent } from "@/lib/api/handler";
import { guestCountBody } from "@/lib/api/schemas";
import { refuseStale } from "@/lib/api/stale";
import { coupleActorName } from "@/lib/changes/server";
import { assertGuestCountFresh, readGuestCountVersion } from "@/lib/couple/contact-version";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

// Invalid JSON and a non-object body (e.g. JSON `null`) both return
// "Неважечко JSON тело" (400); a missing, negative or non-integer count
// returns the route's "не-негативен број" message. No fallbackError: this
// route never caught handler errors, so they still propagate to Next.js.
export const PATCH = withCoupleEvent(
  ({ eventId, body, request }) =>
    // Group D decision 3: a save made from an older version gets a 409 with the estimate as it is now.
    refuseStale(async () => {
      const guestCount = body.guest_count_estimate;

      // The RPC takes no version, so this is read-then-write: a change landing
      // between the check and the RPC is not caught (accepted, tiny window).
      await assertGuestCountFresh(eventId, body.updated_at);
      const client = createServiceRoleClient();
      const { error } = await client.rpc("couple_set_guest_count", {
        p_event_id: eventId,
        p_count: guestCount,
        p_changed_by: await coupleActorName(request, eventId),
      });
      if (error) return errorResponse(error, "Не успеа зачувувањето на бројот на гости.", request); // SEC-003 / SR-04

      return NextResponse.json({ guest_count_estimate: guestCount, updated_at: (await readGuestCountVersion(eventId)).updated_at });
    }),
  { invalidJsonError: "Неважечко JSON тело", body: guestCountBody },
);
