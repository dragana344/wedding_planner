import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { deleteRoomChecked, updateRoomForVenue } from "@/lib/venue/rooms";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { layoutLockRefusal } from "@/lib/venue/layout-unlock";
import { diffSnapshots } from "@/lib/venue/audit-changes";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, roomPatchBody, uuid } from "@/lib/api/schemas";

// A hall's name, address, map link or size (0190): manager only, audited
// with what changed.
export const PATCH = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const resizes = body.width_cm !== undefined || body.height_cm !== undefined;
      const locked = resizes ? await layoutLockRefusal(request, who.venueId) : null;
      if (locked) return locked;
      const result = await updateRoomForVenue(who.venueId, params.roomId, body, createServiceRoleClient());
      if (!result) return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      const pick = (r: typeof result.before) => ({ name: r.name, address: r.address ?? null, map_url: r.map_url ?? null, width_cm: r.width_cm, height_cm: r.height_cm });
      const changes = diffSnapshots(pick(result.before), pick(result.after));
      if (changes.length > 0) {
        await recordAudit({
          action: "room_updated", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.roomId,
          details: { name: result.after.name, changes }, managerName: who.managerName,
        });
      }
      return NextResponse.json({ room: result.after });
    } catch (err) {
      return errorResponse(err, "Не успеа зачувувањето. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: roomPatchBody, params: z.object({ roomId: uuid }) },
);

// Deleting a hall (0189): manager only. Refused while it has an event or a
// reservation that hasn't ended. A hall with any history is archived
// (0190) — it stays on past events and can be restored; only a hall with
// no history at all is deleted.
export const DELETE = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const result = await deleteRoomChecked(who.venueId, params.roomId, createServiceRoleClient());
      if (!result) return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      if ("refused" in result) return NextResponse.json({ error: result.refused }, { status: 409 });
      await recordAudit({
        action: result.result === "archived" ? "room_archived" : "room_deleted", actorType: "staff", actorId: who.actorId,
        venueId: who.venueId, targetId: params.roomId,
        details: { name: result.name, past_events: result.past_events, past_reservations: result.past_reservations },
        managerName: who.managerName,
      });
      return NextResponse.json({ result: result.result });
    } catch (err) {
      return errorResponse(err, "Не успеа бришењето на просторијата. Обидете се повторно.", request);
    }
  },
  { params: z.object({ roomId: uuid }) },
);
