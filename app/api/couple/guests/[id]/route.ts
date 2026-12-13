import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { guestUpdateBody, idParams } from "@/lib/api/schemas";
import { updateGuest, updateGuestStatus, updateGuestSide, updateGuestInvited, setGuestMenuCounts, deleteGuest, getGuest } from "@/lib/couple/guests";
import { coupleActorName } from "@/lib/changes/server";
import { noteNumbersChange } from "@/lib/couple/numbers-changes";
import { trackCoupleEdit } from "@/lib/couple/rsvp-answers";
import { refuseStale } from "@/lib/api/stale";

// After a write that can move the menu numbers: flag it to the venue if they were already sent (0182).
async function numbersMoved(request: Request, eventId: string) {
  await noteNumbersChange(eventId, await coupleActorName(request, eventId));
}

export const PATCH = withCoupleEvent(
  async ({ request, eventId, params, body }) => {
    if (body.type === "status") {
      // Decision 8: the couple's own changes are in the answer history too (0184).
      const guest = await trackCoupleEdit(eventId, params.id, () => updateGuestStatus(eventId, params.id, body.rsvp_status));
      await numbersMoved(request, eventId);
      return NextResponse.json(guest);
    }
    if (body.type === "menus") {
      const guest = await trackCoupleEdit(eventId, params.id, () => setGuestMenuCounts(eventId, params.id, body.counts, body.no_meal_count));
      await numbersMoved(request, eventId);
      return NextResponse.json(guest);
    }
    if (body.type === "side") {
      return NextResponse.json(await updateGuestSide(eventId, params.id, body.side));
    }
    if (body.type === "invited") {
      return NextResponse.json(await updateGuestInvited(eventId, params.id, body.invited_party_size));
    }
    // Group D decision 3: the plain edit made from an older version of the
    // guest gets a 409 with the guest as they are now (the quick toggles above don't check).
    return refuseStale(async () => {
      // Only the attendance (and nothing that counts) changed: the venue's numbers did not move.
      const before = body.attendance ? await getGuest(eventId, params.id) : null;
      const updated = await trackCoupleEdit(eventId, params.id, () =>
        updateGuest(
          eventId,
          params.id,
          {
            full_name: body.full_name,
            phone: body.phone || null,
            email: body.email || null,
            party_size: body.party_size ?? 1,
            notes: body.notes || null,
            side: body.side || null,
            invited_party_size: body.invited_party_size,
            ...(body.attendance ? { attendance: body.attendance } : {}),
            ...(body.group_name !== undefined ? { group_name: body.group_name } : {}),
          },
          body.updated_at,
        ),
      );
      if (!before || (body.party_size ?? 1) !== before.party_size) await numbersMoved(request, eventId);
      return NextResponse.json(updated);
    });
  },
  { params: idParams, body: guestUpdateBody, fallbackError: "Не успеа ажурирањето на гостинот." },
);

export const DELETE = withCoupleEvent(
  async ({ request, eventId, params }) => {
    await deleteGuest(eventId, params.id);
    await numbersMoved(request, eventId);
    return NextResponse.json({ ok: true });
  },
  { params: idParams, fallbackError: "Не успеа бришењето на гостинот." },
);
