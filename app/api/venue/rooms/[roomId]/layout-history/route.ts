import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getRoomById } from "@/lib/venue/rooms";
import { undoRoomStep, redoRoomStep } from "@/lib/venue/room-layout-history";
import { asRefusal, requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { INVALID_JSON_ERROR, roomLayoutStepBody, uuid } from "@/lib/api/schemas";
import { errorResponse, withPublic } from "@/lib/api/handler";

// The room floor plan's "Врати" / "Повтори" (0189): a step can remove
// elements, which staff can't do from the browser, so it runs here —
// manager only, and refused when it would remove a table a live
// reservation or seating uses (restore_room_layout).
export const POST = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    const db = createServiceRoleClient();
    try {
      const room = await getRoomById(params.roomId, db);
      if (!room || room.venue_id !== who.venueId) return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      const result = await (body.step === "undo" ? undoRoomStep(params.roomId, db) : redoRoomStep(params.roomId, db));
      await recordAudit({
        action: body.step === "undo" ? "room_layout_undone" : "room_layout_redone", actorType: "staff", actorId: who.actorId,
        venueId: who.venueId, targetId: params.roomId, details: { name: room.name }, managerName: who.managerName,
      });
      return NextResponse.json(result);
    } catch (err) {
      return errorResponse(asRefusal(err), body.step === "undo" ? "Не успеа враќањето. Обидете се повторно." : "Не успеа повторувањето. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: roomLayoutStepBody, params: z.object({ roomId: uuid }) },
);
