import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
// Group E decision 4: support stays open at every restriction level, blocked included.
import { getStaffVenueIdAnyLevel } from "@/lib/venue/venue-access";
import { listVenueSupportTickets, submitVenueSupportTicket } from "@/lib/venue/support";
import { supportCaller } from "@/lib/venue/support-caller";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, SUPPORT_TICKET_REQUIRED_ERROR, supportTicketBody } from "@/lib/api/schemas";

/** The venue's earlier tickets to the support team: managers only (supportCaller). */
export const GET = withPublic(async ({ request }) => {
  try {
    const who = await supportCaller(request);
    if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
    return NextResponse.json({ tickets: await listVenueSupportTickets(who.venueId) });
  } catch (err) {
    return errorResponse(err, "Барањата не можеа да се вчитаат.", request);
  }
});

// Not actually public: the venue is resolved from the signed-in session
// below (never a client-supplied id), same as /api/venue/privacy — withPublic
// here just means "no middleware-attached identity to read", not "no auth".
export const POST = withPublic(
  async ({ request, body }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getStaffVenueIdAnyLevel(supabase);
    if (!venueId) return NextResponse.json({ error: "Сесијата истече. Најавете се повторно." }, { status: 401 });
    try {
      const ticket = await submitVenueSupportTicket(venueId, body);
      return NextResponse.json({ ok: true, ticket });
    } catch (err) {
      return errorResponse(err, "Барањето не се испрати. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: supportTicketBody, invalidBodyError: SUPPORT_TICKET_REQUIRED_ERROR },
);
