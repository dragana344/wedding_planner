import { NextResponse } from "next/server";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { setVenueCoupleTicketStatus } from "@/lib/support/venue-couple-tickets";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { idParams, venueTicketStatusBody } from "@/lib/api/schemas";

// "Затвори" / "Отвори повторно" on a couple's ticket the venue handles
// (0206). Manager only; a forwarded ticket's status is the admin's (409).
export const POST = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request, { anyLevel: true });
    if (who instanceof NextResponse) return who;
    try {
      const result = await setVenueCoupleTicketStatus(who.venueId, params.id, body.status);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      await recordAudit({
        action: "venue_support_ticket_status", actorType: "staff", actorId: who.actorId, venueId: who.venueId,
        eventId: result.ticket.eventId, targetId: params.id, details: { status: body.status }, managerName: who.managerName,
      });
      return NextResponse.json({ ok: true, ticket: result.ticket });
    } catch (err) {
      return errorResponse(err, "Не успеа промената. Обидете се повторно.", request);
    }
  },
  { params: idParams, body: venueTicketStatusBody },
);
