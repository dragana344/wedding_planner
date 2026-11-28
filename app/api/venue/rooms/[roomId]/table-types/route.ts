import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { createTableType } from "@/lib/venue/rooms";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, tableTypeBody, uuid } from "@/lib/api/schemas";

// A new table type in a hall (0190): manager only.
export const POST = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const tableType = await createTableType(who.venueId, { ...body, room_id: params.roomId }, createServiceRoleClient());
      if (!tableType) return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      await recordAudit({
        action: "table_type_created", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: tableType.id,
        details: { room_id: params.roomId, name: tableType.name, seats: tableType.seats, quantity: tableType.quantity },
        managerName: who.managerName,
      });
      return NextResponse.json({ tableType });
    } catch (err) {
      return errorResponse(err, "Не успеа зачувувањето на видот маса. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: tableTypeBody, params: z.object({ roomId: uuid }) },
);
