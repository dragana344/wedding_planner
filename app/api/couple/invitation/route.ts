// app/api/couple/invitation/route.ts
import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { invitationBody } from "@/lib/api/schemas";
import { refuseStale } from "@/lib/api/stale";
import { getInvitation, upsertInvitation } from "@/lib/couple/invitations";

export const GET = withCoupleEvent(
  async ({ eventId }) => NextResponse.json(await getInvitation(eventId)),
  { feature: "invitation", fallbackError: "Не успеа вчитувањето на поканата." },
);

export const PUT = withCoupleEvent(
  ({ eventId, body }) =>
    // Group D decision 3: a save made from an older version gets a 409 with the invitation as it is now.
    refuseStale(async () => {
      const saved = await upsertInvitation(
        eventId,
        {
          template_id: body.template_id,
          message: body.message || null,
          ...(body.font_id !== undefined ? { font_id: body.font_id } : {}),
          ...(body.palette_id !== undefined ? { palette_id: body.palette_id } : {}),
        },
        body.updated_at,
      );
      return NextResponse.json(saved);
    }),
  { feature: "invitation", body: invitationBody, fallbackError: "Не успеа зачувувањето на поканата." },
);
