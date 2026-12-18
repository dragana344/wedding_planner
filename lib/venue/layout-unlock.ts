import "server-only";
import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { hashSessionToken } from "@/lib/couple/session-hash";
import { requireManagerElevation, requireOwnerElevation, MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";

// The lock on a hall's fixed layout (walls, columns, doors, the room's size).
// The owner always passes; another manager enters the venue's PIN once
// (POST /api/venue/layout-unlock) and it holds for that manager login (0237).
// Undo/redo and loading a saved plan are not checked: they only bring back a
// layout that somebody with the lock open had made.

export const LAYOUT_LOCKED_ERROR = "Фиксниот распоред е заклучен. Отклучете го со лозинката за распоред.";

/** Remembers the unlock on the manager login the request carries. */
export async function rememberLayoutUnlock(request: Request, venueId: string): Promise<void> {
  const token = request.headers.get(MANAGER_TOKEN_HEADER);
  if (!token) return;
  const { error } = await createServiceRoleClient()
    .from("venue_manager_elevations")
    .update({ layout_unlocked_at: new Date().toISOString() })
    .eq("token", await hashSessionToken(token))
    .eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * Null when the caller may change the fixed layout, else the refusal. 423
 * rather than 403: a 403 tells the browser that the manager login is gone.
 */
export async function layoutLockRefusal(request: Request, venueId: string): Promise<NextResponse | null> {
  if (await requireOwnerElevation(request, venueId)) return null;
  const token = request.headers.get(MANAGER_TOKEN_HEADER);
  if (token && (await requireManagerElevation(request, venueId))) {
    const { data, error } = await createServiceRoleClient()
      .from("venue_manager_elevations")
      .select("layout_unlocked_at")
      .eq("token", await hashSessionToken(token))
      .maybeSingle();
    if (error) throw error;
    if (data?.layout_unlocked_at) return null;
  }
  return NextResponse.json({ error: LAYOUT_LOCKED_ERROR }, { status: 423 });
}
