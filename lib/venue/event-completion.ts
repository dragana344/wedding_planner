import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

// Decision 4: every event that has ended (its end time, Skopje) is marked
// "Завршен" by the daily cron (app/api/cron/retention), cancelled ones left
// as they are. complete_ended_events (0187) writes one system audit row per
// event; a mini event's reservation follows (events_sync_mini_reservation).
export async function runEventCompletion(client: SupabaseClient = createServiceRoleClient()): Promise<{ events_completed: number }> {
  const { data, error } = await client.rpc("complete_ended_events");
  if (error) throw error;
  return { events_completed: (data as number | null) ?? 0 };
}
