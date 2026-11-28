import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getRoomById } from "@/lib/venue/rooms";
import { saveRoomPreset, type SnapshotElement } from "@/lib/venue/room-presets";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, roomPresetSaveBody, uuid } from "@/lib/api/schemas";

// Saving a hall's plan under a name (0190): manager only — from the floor
// plan (the hall's current plan) or the event wizard (the plan just built).
export const POST = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    const db = createServiceRoleClient();
    try {
      const room = await getRoomById(params.roomId, db);
      if (!room || room.venue_id !== who.venueId) return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      const preset = await saveRoomPreset(params.roomId, body.name, db, body.elements as SnapshotElement[] | undefined);
      await recordAudit({
        action: "room_preset_saved", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.roomId,
        details: { name: room.name, preset_name: preset.name }, managerName: who.managerName,
      });
      return NextResponse.json({ preset });
    } catch (err) {
      return errorResponse(err, "Планот не можеше да се зачува.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: roomPresetSaveBody, params: z.object({ roomId: uuid }) },
);
