import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { effectiveSeatingSelfEditEnabled } from "@/lib/seating/self-edit";

/**
 * Whether the couple may change this event's seating at all: a full event (a
 * mini-event has no seating editor) whose venue leaves self-editing on
 * (effectiveSeatingSelfEditEnabled). The page hides the editor by the same
 * rule; withCoupleEvent asks here before every write with `feature: "seating"`,
 * so a direct API call is refused too.
 */
export async function coupleCanEditSeating(eventId: string, client: SupabaseClient = createServiceRoleClient()): Promise<boolean> {
  const { data, error } = await client
    .from("events")
    .select("seating_mode, seating_self_edit_enabled, venues(couple_seating_self_edit_enabled)")
    .eq("id", eventId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.seating_mode === "mini") return false;
  const venue = data.venues as unknown as { couple_seating_self_edit_enabled: boolean } | null;
  return effectiveSeatingSelfEditEnabled(venue?.couple_seating_self_edit_enabled ?? false, data.seating_self_edit_enabled as boolean | null);
}
