import { NextResponse } from "next/server";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { listVenueCoupleTickets } from "@/lib/support/venue-couple-tickets";
import { errorResponse, withPublic } from "@/lib/api/handler";

// "Пораки од парови" (decision 7, 0206): the venue's couples' support
// tickets. Manager only — the same people who see the couple's contacts
// (0117), since a ticket's free text can carry personal details. The route
// re-verifies the elevation itself; the venue comes from the session.
export const GET = withPublic(async ({ request }) => {
  const who = await requireManagerCaller(request, { anyLevel: true });
  if (who instanceof NextResponse) return who;
  try {
    return NextResponse.json({ tickets: await listVenueCoupleTickets(who.venueId) });
  } catch (err) {
    return errorResponse(err, "Пораките не можеа да се вчитаат.", request);
  }
});
