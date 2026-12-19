import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import {
  getVenueReservation,
  isActiveReservation,
  updateReservationTables,
  ReservationNotFoundError,
} from "@/lib/venue/reservations";
import { assertEventNotEnded, PastEventError } from "@/lib/venue/events";
import { listRoomLayoutElements, numberTables } from "@/lib/venue/floorplan";
import { reservationCaller, staffNameMissing } from "@/lib/venue/reservation-caller";
import { recordAudit } from "@/lib/audit";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, reservationTablesBody, uuid } from "@/lib/api/schemas";

// A mini event's Маси window (MiniEventTablesTab): staff add or remove
// tables as the guest count changes. It used to write straight from the
// browser, unaudited; decision 6 wants the person's name and the change,
// so it goes through here: the staff member's typed name (or the manager),
// and the tables by their floor-plan numbers before → after.

const paramsSchema = z.object({ reservationId: uuid });

export const PUT = withPublic(
  async ({ request, params, body }) => {
    const who = await reservationCaller(request);
    if (!who) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const noName = staffNameMissing(who);
    if (noName) return noName;
    const db = createServiceRoleClient();
    try {
      const reservation = await getVenueReservation(params.reservationId, who.venueId, db);
      if (!reservation) throw new ReservationNotFoundError();
      if (!isActiveReservation(reservation)) {
        return NextResponse.json({ error: "Масите се менуваат само на активна резервација." }, { status: 400 });
      }
      // Decision 4: once the mini event has ended its tables are history too.
      if (reservation.event_id) await assertEventNotEnded(reservation.event_id, who.venueId, db);
      // The service role bypasses RLS: only this hall's tables.
      const numbers = numberTables(await listRoomLayoutElements(reservation.room_id, db));
      const tableIds = [...new Set(body.table_ids)];
      if (tableIds.some((id) => !numbers.has(id))) {
        return NextResponse.json({ error: "Една или повеќе маси не се во оваа сала." }, { status: 400 });
      }
      const label = (ids: string[]) => ids.map((id) => numbers.get(id)!).sort((a, b) => a - b).map(String);
      const updated = await updateReservationTables(
        reservation.id, who.venueId, reservation.room_id, reservation.date, reservation.start_time, reservation.end_time, tableIds, db,
      );
      const before = label(reservation.table_ids.filter((id) => numbers.has(id)));
      const after = label(tableIds);
      if (before.join() !== after.join()) {
        await recordAudit({
          action: "reservation_tables_changed", actorType: "staff", actorId: who.actorId,
          venueId: who.venueId, eventId: reservation.event_id, targetId: reservation.id,
          details: { date: reservation.date, start_time: reservation.start_time, changes: [{ field: "tables", before, after }] },
          managerName: who.managerName, staffName: who.staffName,
        });
      }
      return NextResponse.json(updated);
    } catch (err) {
      if (err instanceof ReservationNotFoundError) return NextResponse.json({ error: err.message }, { status: 404 });
      if (err instanceof PastEventError) return NextResponse.json({ error: err.message }, { status: 409 });
      return errorResponse(err, "Не успеа зачувувањето на масите. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: reservationTablesBody, params: paramsSchema, invalidBodyError: "Неважечки маси." },
);
