import "server-only";
import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { readStaffName, STAFF_NAME_REQUIRED_ERROR } from "@/lib/venue/staff-name";

// Who is changing a reservation (the /api/venue/reservations routes): the
// staff session's venue and user, the elevated manager when there is one,
// else the name the staff member typed (decision 6, 0188).

export type ReservationCaller = { venueId: string; actorId: string | null; managerName: string | null; staffName: string | null };

export async function reservationCaller(request: Request): Promise<ReservationCaller | null> {
  const supabase = await createServerSupabaseClient();
  const venueId = await getCurrentVenueId(supabase);
  if (!venueId) return null;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const manager = await requireManagerElevation(request, venueId);
  return {
    venueId,
    actorId: user?.id ?? null,
    managerName: manager?.managerName ?? null,
    staffName: manager ? null : readStaffName(request),
  };
}

/** A staff write needs the person's name unless a manager is logged in: the 400 to return, or null. */
export function staffNameMissing(who: Pick<ReservationCaller, "managerName" | "staffName">): NextResponse | null {
  return who.managerName || who.staffName ? null : NextResponse.json({ error: STAFF_NAME_REQUIRED_ERROR }, { status: 400 });
}
