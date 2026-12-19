import { NextResponse } from "next/server";
// Group E decision 4: support stays open at every restriction level, blocked included.
import { supportCaller } from "@/lib/venue/support-caller";
import { getRequesterThread, replyAsRequester } from "@/lib/support/tickets";
import { withPublic } from "@/lib/api/handler";
import { idParams, supportReplyBody } from "@/lib/api/schemas";

// A venue's own ticket thread, for its managers (supportCaller). Not actually public: the venue is resolved
// from the signed-in session (never a client-supplied id), same as
// ../route.ts — withPublic only means "no middleware-attached identity".
const NOT_FOUND = "Барањето не е пронајдено.";

export const GET = withPublic(
  async ({ request, params }) => {
    const who = await supportCaller(request);
    if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
    const thread = await getRequesterThread({ venueId: who.venueId }, params.id);
    if (!thread) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    return NextResponse.json(thread);
  },
  { params: idParams, fallbackError: "Разговорот не можеше да се вчита." },
);

export const POST = withPublic(
  async ({ request, params, body }) => {
    const who = await supportCaller(request);
    if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
    const result = await replyAsRequester({ venueId: who.venueId }, params.id, body.body);
    if (!result) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    return NextResponse.json({ ok: true, ...result });
  },
  { params: idParams, body: supportReplyBody, fallbackError: "Пораката не се испрати. Обидете се повторно." },
);
