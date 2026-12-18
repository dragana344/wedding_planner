import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { addRoomElementForVenue, listRoomLayoutElements, numberTables, type RoomLayoutElement } from "@/lib/venue/floorplan";
import { getRoomById } from "@/lib/venue/rooms";
import { recordAroundRoom } from "@/lib/venue/room-layout-history";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { layoutLockRefusal } from "@/lib/venue/layout-unlock";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, roomElementCreateBody, uuid } from "@/lib/api/schemas";

// A new element on a hall's floor plan (0190): manager only. The hall's
// plan is shared by every date, so staff only read it; the step is kept for
// "Врати".
export const POST = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    const db = createServiceRoleClient();
    try {
      const room = await getRoomById(params.roomId, db);
      if (!room || room.venue_id !== who.venueId || room.archived_at) {
        return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      }
      const { kind, ...input } = body;
      const locked = kind === "fixed" ? await layoutLockRefusal(request, who.venueId) : null;
      if (locked) return locked;
      const created = await recordAroundRoom(params.roomId, () =>
        addRoomElementForVenue(who.venueId, kind, { ...input, room_id: params.roomId }, db),
      db);
      if (!created) return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      const number = kind === "movable" ? numberTables(await listRoomLayoutElements(params.roomId, db)).get(created.id) ?? null : null;
      await recordAudit({
        action: "room_layout_edited", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.roomId,
        details: {
          name: room.name, op: "add", element_type: (created as RoomLayoutElement).element_type, kind, table_number: number,
        },
        managerName: who.managerName,
      });
      return NextResponse.json({ element: created });
    } catch (err) {
      return errorResponse(err, "Не успеа додавањето на елементот. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: roomElementCreateBody, params: z.object({ roomId: uuid }) },
);
