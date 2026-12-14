import { NextResponse } from "next/server";
import { errorResponse, withCoupleEvent } from "@/lib/api/handler";
import { contactInfoBody } from "@/lib/api/schemas";
import { refuseStale } from "@/lib/api/stale";
import { coupleActorName } from "@/lib/changes/server";
import { assertContactFresh, readContactVersion } from "@/lib/couple/contact-version";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

// No fallbackError: this route never caught handler errors, so they still
// propagate to Next.js unchanged.
export const PATCH = withCoupleEvent(
  ({ eventId, body, request }) =>
    // Group D decision 3: a save made from an older version gets a 409 with the details as they are now.
    refuseStale(async () => {
      // The RPC takes no version, so this is read-then-write: a change landing
      // between the check and the RPC is not caught (accepted, tiny window).
      await assertContactFresh(eventId, body.updated_at);
      const client = createServiceRoleClient();
      const { error } = await client.rpc("couple_set_contact_info", {
        p_event_id: eventId,
        p_email: body.contact_email ?? null,
        p_email_2: body.contact_email_2 ?? null,
        p_phone: body.contact_phone ?? null,
        p_changed_by: await coupleActorName(request, eventId),
      });
      if (error) return errorResponse(error, "Не успеа зачувувањето на контакт податоците.", request); // SEC-003 / SR-04
      return NextResponse.json({ ok: true, updated_at: (await readContactVersion(eventId)).updated_at });
    }),
  { invalidJsonError: "Неважечко JSON тело", body: contactInfoBody },
);
