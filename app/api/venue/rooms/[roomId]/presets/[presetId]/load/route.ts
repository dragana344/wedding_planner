import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getRoomById } from "@/lib/venue/rooms";
import { loadRoomPresetChecked, ReservationsBlockPresetLoadError } from "@/lib/venue/room-presets";
import { recordAroundRoom } from "@/lib/venue/room-layout-history";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { uuid } from "@/lib/api/schemas";

// "Вчитај план" (0189): replaces the hall's elements with a saved plan's —
// manager only, refused while a live reservation or seating uses one of the
// current tables. Tables with booking history are archived, not deleted
// (0190), and the step is kept for "Врати".
export const POST = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    const db = createServiceRoleClient();
    try {
      const room = await getRoomById(params.roomId, db);
      if (!room || room.venue_id !== who.venueId) return NextResponse.json({ error: "Планот не е пронајден." }, { status: 404 });
      const loaded = await recordAroundRoom(params.roomId, () => loadRoomPresetChecked(who.venueId, params.roomId, params.presetId, db), db, Boolean);
      if (!loaded) return NextResponse.json({ error: "Планот не е пронајден." }, { status: 404 });
      const { data: preset } = await db.from("room_layout_presets").select("name").eq("id", params.presetId).maybeSingle();
      await recordAudit({
        action: "room_preset_loaded", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.roomId,
        details: { name: room.name, preset_id: params.presetId, preset_name: preset?.name ?? null }, managerName: who.managerName,
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      if (err instanceof ReservationsBlockPresetLoadError) return NextResponse.json({ error: err.message }, { status: 409 });
      return errorResponse(err, "Не успеа вчитувањето на планот. Обидете се повторно.", request);
    }
  },
  { params: z.object({ roomId: uuid, presetId: uuid }) },
);
