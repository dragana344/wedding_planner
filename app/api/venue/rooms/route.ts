import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { createRoom } from "@/lib/venue/rooms";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, roomCreateBody } from "@/lib/api/schemas";

// A new hall (0190): manager only, like every other change to halls.
export const POST = withPublic(
  async ({ request, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const room = await createRoom(who.venueId, body.name, { address: body.address, map_url: body.map_url }, createServiceRoleClient());
      await recordAudit({
        action: "room_created", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: room.id,
        details: { name: room.name }, managerName: who.managerName,
      });
      return NextResponse.json({ room });
    } catch (err) {
      return errorResponse(err, "Не успеа додавањето на просторијата. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: roomCreateBody },
);
