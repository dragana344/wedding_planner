import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { deleteTableTypeForVenue, updateTableTypeForVenue } from "@/lib/venue/rooms";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { diffSnapshots } from "@/lib/venue/audit-changes";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, tableTypeBody, uuid } from "@/lib/api/schemas";

// Changing a table type (0190): manager only, audited with what changed.
// Fewer seats unseat the guests above them (0076), after the form's confirm.
export const PATCH = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const result = await updateTableTypeForVenue(who.venueId, params.tableTypeId, body, createServiceRoleClient());
      if (!result) return NextResponse.json({ error: "Видот маса не е пронајден." }, { status: 404 });
      const pick = (t: typeof result.before) => ({ name: t.name, shape: t.shape, seats: t.seats, width_cm: t.width_cm, length_cm: t.length_cm, quantity: t.quantity });
      const changes = diffSnapshots(pick(result.before), pick(result.after));
      if (changes.length > 0) {
        await recordAudit({
          action: "table_type_updated", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.tableTypeId,
          details: { room_id: result.after.room_id, name: result.after.name, changes }, managerName: who.managerName,
        });
      }
      return NextResponse.json({ tableType: result.after });
    } catch (err) {
      return errorResponse(err, "Не успеа зачувувањето на видот маса. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: tableTypeBody, params: z.object({ roomId: uuid, tableTypeId: uuid }) },
);

// Removing a table type from a hall (0189): manager only. Its placed tables
// stay, without a type.
export const DELETE = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const result = await deleteTableTypeForVenue(who.venueId, params.tableTypeId, createServiceRoleClient());
      // The venue scopes it; the hall in the path is only where the screen is.
      if (!result) return NextResponse.json({ error: "Видот маса не е пронајден." }, { status: 404 });
      await recordAudit({
        action: "table_type_deleted", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.tableTypeId,
        details: { room_id: result.room_id, name: result.name, seats: result.seats, quantity: result.quantity },
        managerName: who.managerName,
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      return errorResponse(err, "Не успеа бришењето на видот маса. Обидете се повторно.", request);
    }
  },
  { params: z.object({ roomId: uuid, tableTypeId: uuid }) },
);
