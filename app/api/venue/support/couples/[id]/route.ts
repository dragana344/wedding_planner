import { NextResponse } from "next/server";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { getVenueCoupleThread, replyAsVenue } from "@/lib/support/venue-couple-tickets";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { idParams, supportReplyBody } from "@/lib/api/schemas";

// One couple ticket's thread, from the venue's side (0206). Manager only,
// like ../route.ts; a ticket of another venue (or one the venue never had)
// is a 404.
const NOT_FOUND = "Барањето не е пронајдено.";

export const GET = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request, { anyLevel: true });
    if (who instanceof NextResponse) return who;
    try {
      const thread = await getVenueCoupleThread(who.venueId, params.id);
      if (!thread) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
      return NextResponse.json(thread);
    } catch (err) {
      return errorResponse(err, "Разговорот не можеше да се вчита.", request);
    }
  },
  { params: idParams },
);

/** The venue's answer, signed with the manager's name. */
export const POST = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request, { anyLevel: true });
    if (who instanceof NextResponse) return who;
    try {
      const result = await replyAsVenue(who.venueId, params.id, body.body, who.managerName);
      if (!result) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
      // Never the message itself in the audit row: ids only.
      await recordAudit({
        action: "venue_support_ticket_reply", actorType: "staff", actorId: who.actorId, venueId: who.venueId,
        eventId: result.ticket.eventId, targetId: params.id, managerName: who.managerName,
      });
      return NextResponse.json({ ok: true, ...result });
    } catch (err) {
      return errorResponse(err, "Пораката не се испрати. Обидете се повторно.", request);
    }
  },
  { params: idParams, body: supportReplyBody },
);
