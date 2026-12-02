import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/** The couple's names for a page header (CoupleHeader), without the whole event summary. */
export async function getCoupleNames(eventId: string): Promise<string> {
  const { data, error } = await createServiceRoleClient().from("events").select("couple_names").eq("id", eventId).single();
  if (error) throw error;
  return (data?.couple_names as string) ?? "";
}
