import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { organizerCreateBody } from "@/lib/api/schemas";
import { createOrganizer, listOrganizers } from "@/lib/couple/organizers";
import { RATE_LIMITS, checkRateLimit, clientIp, rateLimitedResponse } from "@/lib/security/rate-limit";

// 0217: the couple's two organizers. The shared login or an organizer may add
// one (up to two in all). Removing one or
// resetting their password is the venue's (no couple route does it).
export const GET = withCoupleEvent(async ({ eventId }) => {
  return NextResponse.json(await listOrganizers(eventId));
}, { fallbackError: "Не успеа вчитувањето на организаторите." });

export const POST = withCoupleEvent(
  async ({ request, eventId, body }) => {
    // The "username is taken" answer is a username oracle: slow it down (same limiter as the password change).
    const limit = await checkRateLimit(RATE_LIMITS.couplePasswordChange, `org-add:${eventId}:${clientIp(request)}`);
    if (!limit.ok) return rateLimitedResponse(limit);
    return NextResponse.json(await createOrganizer(eventId, body));
  },
  { body: organizerCreateBody, fallbackError: "Не успеа додавањето на организаторот." },
);
