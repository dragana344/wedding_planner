import { NextResponse } from "next/server";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { RSVP_NOT_FOUND_ERROR, slugParams } from "@/lib/api/schemas";
import { identifyGreetingSender } from "@/lib/couple/invite-greetings";
import { ALBUM_RATE_LIMITS, GREETING_ERROR, invitationGreetingIdentifyBody } from "@/lib/media/guest-api";
import { checkRateLimit, clientIp, rateLimitedResponse } from "@/lib/security/rate-limit";

// 0152: the shared link's way to open the greeting box before the guest has
// answered the RSVP. A browser that already answered continues as that answer;
// anyone else as the name they typed, unconfirmed. The response is the same
// for every name (T0.6): it never says who is on the list or who has already
// sent a greeting. Personal links never need this (see ../route.ts).
export const POST = withPublic(
  async ({ request, params, body }) => {
    const limit = await checkRateLimit(ALBUM_RATE_LIMITS.greetingIdentify, `invite:${params.slug}:${clientIp(request)}`);
    if (!limit.ok) return rateLimitedResponse(limit);
    try {
      const result = await identifyGreetingSender(params.slug, { fullName: body.full_name, remember: body.remember });
      if (!result) return NextResponse.json({ error: RSVP_NOT_FOUND_ERROR }, { status: 404 });
      return NextResponse.json(result);
    } catch (err) {
      return errorResponse(err, GREETING_ERROR, request);
    }
  },
  { params: slugParams, invalidParamsError: RSVP_NOT_FOUND_ERROR, body: invitationGreetingIdentifyBody, invalidBodyError: GREETING_ERROR },
);
