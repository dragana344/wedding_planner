import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { idParams } from "@/lib/api/schemas";
import { agendaPhotoViewUrl, createAgendaPhotoUpload, removeAgendaPhoto } from "@/lib/couple/agenda-photo";
import { RATE_LIMITS, checkRateLimit, rateLimitedResponse } from "@/lib/security/rate-limit";

// D2 step 1: a signed upload for a server-chosen path; the photo itself goes
// from the browser straight to Storage, then ./confirm attaches it.
export const POST = withCoupleEvent(
  async ({ eventId, params }) => {
    // Same budget as the invitation photo: 20 uploads per hour, counted per event and place.
    const limit = await checkRateLimit(RATE_LIMITS.invitationPhoto, `agenda:${eventId}`);
    if (!limit.ok) return rateLimitedResponse(limit);
    return NextResponse.json(await createAgendaPhotoUpload(eventId, params.id));
  },
  { feature: "agenda", params: idParams, fallbackError: "Не успеа прикачувањето на фотографијата." },
);

// The file is private: the page's <img> points here, and this answers with a
// 60-second signed link that is never stored or cached.
export const GET = withCoupleEvent(
  async ({ eventId, params }) => {
    const url = await agendaPhotoViewUrl(eventId, params.id);
    if (!url) return NextResponse.json({ error: "Ставката нема фотографија." }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
    return new NextResponse(null, { status: 307, headers: { Location: url, "Cache-Control": "private, no-store" } });
  },
  { feature: "agenda", params: idParams, fallbackError: "Не успеа вчитувањето на фотографијата." },
);

export const DELETE = withCoupleEvent(
  async ({ eventId, params }) => NextResponse.json(await removeAgendaPhoto(eventId, params.id)),
  { feature: "agenda", params: idParams, fallbackError: "Не успеа отстранувањето на фотографијата." },
);
