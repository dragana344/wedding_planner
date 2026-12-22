import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { guestsEmailBody } from "@/lib/api/schemas";
import { sendInvitationEmails } from "@/lib/couple/invitation-sending";
import { resolveOrigin } from "@/lib/origin";
import { rateLimitedResponse } from "@/lib/security/rate-limit";

// A9: email guests their personal invitation links through Resend. Links
// point at NEXT_PUBLIC_SITE_URL (the public domain, shared with the QR
// codes) when set, else at this request's Host (lib/origin.ts).
// One email after another: 200 guests take a few minutes at worst.
export const maxDuration = 300;

export const POST = withCoupleEvent(
  async ({ request, eventId, body }) => {
    const origin = resolveOrigin((name) => request.headers.get(name), process.env.NEXT_PUBLIC_SITE_URL);
    const { limited, ...result } = await sendInvitationEmails(eventId, body.guest_ids, origin, body.resend);
    return limited ? rateLimitedResponse(limited) : NextResponse.json(result);
  },
  { feature: "personal_invite_links", body: guestsEmailBody, fallbackError: "Не успеа праќањето на поканите." },
);
