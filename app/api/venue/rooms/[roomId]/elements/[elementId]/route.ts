import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import {
  deleteFixedElementForVenue,
  deleteRoomElementChecked,
  listRoomLayoutElements,
  numberTables,
  updateRoomElementForVenue,
  type RoomLayoutElement,
} from "@/lib/venue/floorplan";
import { getRoomById } from "@/lib/venue/rooms";
import { recordAroundRoom } from "@/lib/venue/room-layout-history";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { layoutLockRefusal } from "@/lib/venue/layout-unlock";
import { diffSnapshots } from "@/lib/venue/audit-changes";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, roomElementPatchBody, uuid } from "@/lib/api/schemas";

const params = z.object({ roomId: uuid, elementId: uuid });

// Moving, resizing or rotating one element of a hall's floor plan (0190):
// manager only, audited with what changed, kept for "Врати".
export const PATCH = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    const db = createServiceRoleClient();
    try {
      const room = await getRoomById(params.roomId, db);
      if (!room || room.venue_id !== who.venueId || room.archived_at) {
        return NextResponse.json({ error: "Просторијата не е пронајдена." }, { status: 404 });
      }
      const { kind, ...patch } = body;
      const locked = kind === "fixed" ? await layoutLockRefusal(request, who.venueId) : null;
      if (locked) return locked;
      const result = await recordAroundRoom(params.roomId, () =>
        updateRoomElementForVenue(who.venueId, params.roomId, params.elementId, kind, patch, db),
      db);
      if (!result) return NextResponse.json({ error: "Елементот не е пронајден." }, { status: 404 });
      const fields = Object.keys(patch) as (keyof typeof patch)[];
      const snap = (el: object) => Object.fromEntries(fields.map((f) => [f, (el as Record<string, number>)[f] ?? null]));
      const changes = diffSnapshots(snap(result.before), snap(result.after));
      const number = kind === "movable" ? numberTables(await listRoomLayoutElements(params.roomId, db)).get(params.elementId) ?? null : null;
      const op = patch.rotation_deg !== undefined ? "rotate" : patch.x_cm !== undefined || patch.y_cm !== undefined ? "move" : "resize";
      if (changes.length > 0) {
        await recordAudit({
          action: "room_layout_edited", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.roomId,
          details: {
            name: room.name, op, element_type: (result.after as RoomLayoutElement).element_type, kind, table_number: number, changes,
          },
          managerName: who.managerName,
        });
      }
      return NextResponse.json({ element: result.after });
    } catch (err) {
      return errorResponse(err, "Не успеа зачувувањето на елементот. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: roomElementPatchBody, params },
);

// Removing one element from a hall's floor plan (0189): manager only.
// Refused while a reservation that hasn't ended, or a live event's seating,
// uses the table. A table with booking history is archived instead (0190):
// it leaves the plan, its old bookings keep it. `?kind=fixed` removes a
// wall, door etc.
export const DELETE = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    const db = createServiceRoleClient();
    const fixed = new URL(request.url).searchParams.get("kind") === "fixed";
    try {
      const room = await getRoomById(params.roomId, db);
      if (!room || room.venue_id !== who.venueId) return NextResponse.json({ error: "Елементот не е пронајден." }, { status: 404 });
      if (fixed) {
        const locked = await layoutLockRefusal(request, who.venueId);
        if (locked) return locked;
        const gone = await recordAroundRoom(params.roomId, () => deleteFixedElementForVenue(who.venueId, params.roomId, params.elementId, db), db);
        if (!gone) return NextResponse.json({ error: "Елементот не е пронајден." }, { status: 404 });
        await recordAudit({
          action: "room_element_deleted", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.elementId,
          details: { room_id: params.roomId, name: room.name, element_type: gone.element_type, kind: "fixed" },
          managerName: who.managerName,
        });
        return NextResponse.json({ ok: true });
      }
      const result = await recordAroundRoom(
        params.roomId,
        () => deleteRoomElementChecked(who.venueId, params.elementId, db),
        db,
        (r) => r !== null && !("refused" in r) && r.room_id === params.roomId,
      );
      if (!result) return NextResponse.json({ error: "Елементот не е пронајден." }, { status: 404 });
      if ("refused" in result) return NextResponse.json({ error: result.refused }, { status: 409 });
      await recordAudit({
        action: result.archived ? "room_element_archived" : "room_element_deleted", actorType: "staff", actorId: who.actorId,
        venueId: who.venueId, targetId: params.elementId,
        details: {
          room_id: result.room_id, name: room.name, element_type: result.element_type, table_role: result.table_role, table_number: result.table_number,
        },
        managerName: who.managerName,
      });
      return NextResponse.json({ ok: true, archived: result.archived });
    } catch (err) {
      return errorResponse(err, "Не успеа бришењето на елементот. Обидете се повторно.", request);
    }
  },
  { params },
);
