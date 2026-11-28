// Browser-side calls to /api/venue/reservations/[id] (0174): status changes,
// the separate hard delete and a mini event's tables go through the server
// so each is audited with the elevated manager's name, or else the staff
// member's typed name (decision 6, required then). No "server-only":
// imported from "use client" components.
import { post } from "@/lib/venue/events-client";
import type { Reservation, ReservationStatus } from "@/lib/venue/reservations";

export async function setReservationStatusViaApi(
  id: string,
  status: ReservationStatus,
  managerToken: string | null,
  staffName: string | null,
): Promise<void> {
  await post(`/api/venue/reservations/${id}`, "PATCH", { status }, managerToken, staffName);
}

export async function deleteReservationViaApi(id: string, managerToken: string | null, staffName: string | null): Promise<void> {
  await post(`/api/venue/reservations/${id}`, "DELETE", undefined, managerToken, staffName);
}

/** Replaces a mini event's tables (its Маси window). */
export function setReservationTablesViaApi(
  id: string,
  tableIds: string[],
  managerToken: string | null,
  staffName: string | null,
): Promise<Reservation> {
  return post(`/api/venue/reservations/${id}/tables`, "PUT", { table_ids: tableIds }, managerToken, staffName);
}
