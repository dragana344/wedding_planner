import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { organizerProfileBody } from "@/lib/api/schemas";
import { organizerId } from "@/lib/couple/organizer-side";
import { updateOwnOrganizerProfile } from "@/lib/couple/organizers";

// 0217: a full organizer's own name / e-mail / phone. Only that login's own
// row, found from the session (never from the request). Stays open after the
// event like the password change: it is the account, not planning data.
export const PATCH = withCoupleEvent(
  async ({ request, eventId, body }) => {
    const id = organizerId(request);
    const updated = id ? await updateOwnOrganizerProfile(eventId, id, body) : null;
    if (!updated) return NextResponse.json({ error: "Само најавен организатор ги менува своите податоци." }, { status: 403 });
    return NextResponse.json(updated);
  },
  { body: organizerProfileBody, allowAfterEvent: true, fallbackError: "Не успеа зачувувањето на податоците." },
);
