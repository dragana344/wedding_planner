import { NextResponse } from "next/server";
import { z } from "zod";
import { withCoupleEvent } from "@/lib/api/handler";
import { guestCreateBody } from "@/lib/api/schemas";
import { listGuests, addGuest, getGuestStats } from "@/lib/couple/guests";
import { coupleActorName } from "@/lib/changes/server";
import { noteNumbersChange } from "@/lib/couple/numbers-changes";

export const GET = withCoupleEvent(
  async ({ eventId }) => {
    const [guests, stats] = await Promise.all([listGuests(eventId), getGuestStats(eventId)]);
    return NextResponse.json({ guests, stats });
  },
  { fallbackError: "Не успеа вчитувањето на гостите." },
);

// Pack D: a guest added by hand may already be answered by the couple.
const guestAddBody = guestCreateBody.extend({ rsvp_status: z.enum(["confirmed", "declined", "pending"]).optional() });

export const POST = withCoupleEvent(
  async ({ request, eventId, body }) => {
    const created = await addGuest(eventId, {
      full_name: body.full_name,
      phone: body.phone || null,
      email: body.email || null,
      party_size: body.party_size ?? 1,
      notes: body.notes || null,
      side: body.side || null,
      invited_party_size: body.invited_party_size ?? null,
      ...(body.attendance ? { attendance: body.attendance } : {}),
      ...(body.group_name ? { group_name: body.group_name } : {}),
      ...(body.rsvp_status ? { rsvp_status: body.rsvp_status } : {}),
    });
    // A guest added already answered moves the menu numbers, like the status change does (0182).
    if (body.rsvp_status && body.rsvp_status !== "pending") await noteNumbersChange(eventId, await coupleActorName(request, eventId));
    return NextResponse.json(created);
  },
  { body: guestAddBody, fallbackError: "Не успеа додавањето на гостинот." },
);
