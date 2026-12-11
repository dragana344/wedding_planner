import { NextResponse } from "next/server";
import { withPublic } from "@/lib/api/handler";
import { slugParams, uuid } from "@/lib/api/schemas";
import { inviteAgendaPhotoUrl } from "@/lib/couple/invite-agenda-photo";
import { RATE_LIMITS, checkRateLimit, clientIp, rateLimitedResponse } from "@/lib/security/rate-limit";

const NO_STORE = { "Cache-Control": "private, no-store" };
const paramsSchema = slugParams.extend({ itemId: uuid });

// The photo of an agenda item on the public invitation (the page's <img>
// points here). Answers 307 to a 60-second signed link, or 404 — the same 404
// for "no photo", "another event's item" and "an item this guest may not see".
export const GET = withPublic(
  async ({ request, params }) => {
    const limit = await checkRateLimit(RATE_LIMITS.seatLookup, `agenda-photo:${params.slug}:${clientIp(request)}`);
    if (!limit.ok) return rateLimitedResponse(limit);
    const g = new URL(request.url).searchParams.get("g");
    const url = await inviteAgendaPhotoUrl(params.slug, params.itemId, g && g.length <= 100 ? g : null);
    if (!url) return NextResponse.json({ error: "Нема фотографија." }, { status: 404, headers: NO_STORE });
    return new NextResponse(null, { status: 307, headers: { Location: url, ...NO_STORE } });
  },
  { params: paramsSchema, invalidParamsError: "Нема фотографија.", fallbackError: "Не успеа вчитувањето на фотографијата." },
);
