import { NextResponse } from "next/server";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { forwardCoupleTicket } from "@/lib/support/venue-couple-tickets";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { idParams } from "@/lib/api/schemas";

// "Препрати до администраторот" (decision 7, 0206): the couple's ticket
// goes to the admin, who sees it as new; the venue still reads and answers
// it. Manager only; the manager's name is stored as forwarded_by.
export const POST = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request, { anyLevel: true });
    if (who instanceof NextResponse) return who;
    try {
      const result = await forwardCoupleTicket(who.venueId, params.id, who.managerName);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      await recordAudit({
        action: "venue_support_ticket_forwarded", actorType: "staff", actorId: who.actorId, venueId: who.venueId,
        eventId: result.ticket.eventId, targetId: params.id, managerName: who.managerName,
      });
      return NextResponse.json({ ok: true, ticket: result.ticket });
    } catch (err) {
      return errorResponse(err, "Барањето не се препрати. Обидете се повторно.", request);
    }
  },
  { params: idParams },
);
