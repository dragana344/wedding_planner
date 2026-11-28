import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { restoreRoomForVenue } from "@/lib/venue/rooms";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { uuid } from "@/lib/api/schemas";

// "Врати" (0190): an archived hall is offered for new events and bookings again. Manager only.
export const POST = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const room = await restoreRoomForVenue(who.venueId, params.roomId, createServiceRoleClient());
      if (!room) return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      await recordAudit({
        action: "room_restored", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.roomId,
        details: { name: room.name }, managerName: who.managerName,
      });
      return NextResponse.json({ room });
    } catch (err) {
      return errorResponse(err, "Не успеа враќањето на просторијата. Обидете се повторно.", request);
    }
  },
  { params: z.object({ roomId: uuid }) },
);
