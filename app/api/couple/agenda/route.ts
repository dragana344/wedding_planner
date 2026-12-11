import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { agendaCreateBody } from "@/lib/api/schemas";
import { listAgendaItems, addAgendaItem } from "@/lib/couple/agenda";

export const GET = withCoupleEvent(
  async ({ eventId }) => NextResponse.json(await listAgendaItems(eventId)),
  { feature: "agenda", fallbackError: "Не успеа вчитувањето на агендата." },
);

export const POST = withCoupleEvent(
  async ({ eventId, body }) => {
    const created = await addAgendaItem(eventId, { time: body.time || null, title: body.title, location: body.location || null, address: body.address || null, map_url: body.map_url?.trim() || null, notes: body.notes || null, ...(body.audience ? { audience: body.audience } : {}) });
    return NextResponse.json(created);
  },
  { feature: "agenda", body: agendaCreateBody, fallbackError: "Не успеа додавањето на ставката." },
);
