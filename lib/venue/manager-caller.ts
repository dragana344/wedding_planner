import "server-only";
import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { getStaffVenueIdAnyLevel } from "@/lib/venue/venue-access";
import { NOT_AUTHENTICATED_ERROR } from "@/lib/api/handler";

// The manager behind a gated venue route (0189: halls, floor plans, table
// types and menus): the staff session's venue and user plus a re-verified
// manager login, for the write (service role) and its audit row.

export type ManagerCaller = { venueId: string; actorId: string | null; managerName: string };

export const MANAGER_REQUIRED_ERROR = "Потребна е најава како менаџер.";

/**
 * `anyLevel`: also for a blocked venue (group E decision 4) — only the
 * support routes, which stay open at every restriction level.
 */
export async function requireManagerCaller(request: Request, options: { anyLevel?: boolean } = {}): Promise<ManagerCaller | NextResponse> {
  const supabase = await createServerSupabaseClient();
  const venueId = options.anyLevel ? await getStaffVenueIdAnyLevel(supabase) : await getCurrentVenueId(supabase);
  if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
  const manager = await requireManagerElevation(request, venueId);
  if (!manager) return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { venueId, actorId: user?.id ?? null, managerName: manager.managerName };
}

/** A Macedonian refusal a 0189 function raised (P0001), as a plain Error the route shows as is; else the error itself. */
export function asRefusal(err: unknown): unknown {
  if (typeof err !== "object" || err === null) return err;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return code === "P0001" && typeof message === "string" && /[А-Яа-я]/.test(message) ? new Error(message) : err;
}
