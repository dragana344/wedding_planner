import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { MAX_LIST_ROWS, checkListBound } from "@/lib/list-bound";
import { StaleError } from "@/lib/api/stale";

export interface Location {
  id: string;
  event_id: string;
  label: string;
  address: string | null;
  map_url: string | null;
  sort_order: number;
  /** The location's version: sent back with an edit, so a stale save is refused (0225). */
  updated_at: string;
}

export interface LocationInput {
  label: string;
  address: string | null;
  map_url: string | null;
}

const COLUMNS = "id, event_id, label, address, map_url, sort_order, updated_at";

export async function listLocations(eventId: string): Promise<Location[]> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_locations")
    .select(COLUMNS)
    .eq("event_id", eventId)
    .order("sort_order")
    .limit(MAX_LIST_ROWS);
  if (error) throw error;
  return checkListBound(data, "event_locations");
}

export async function addLocation(eventId: string, input: LocationInput): Promise<Location> {
  const client = createServiceRoleClient();
  const { data: last } = await client
    .from("event_locations")
    .select("sort_order")
    .eq("event_id", eventId)
    .order("sort_order", { ascending: false })
    .limit(1);
  const nextSortOrder = last && last.length > 0 ? last[0].sort_order + 1 : 0;
  const { data, error } = await client
    .from("event_locations")
    .insert({ event_id: eventId, ...input, sort_order: nextSortOrder })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export const LOCATION_GONE_ERROR = "Локацијата повеќе не постои.";

/**
 * Saves the location. `loadedUpdatedAt` is the version the editor loaded: the
 * save lands only on it (same statement), otherwise a StaleError carries the
 * location as it is now. Left out, nothing is checked.
 */
export async function updateLocation(
  eventId: string,
  locationId: string,
  input: LocationInput,
  loadedUpdatedAt?: string | null,
): Promise<Location> {
  const client = createServiceRoleClient();
  let query = client.from("event_locations").update(input).eq("id", locationId).eq("event_id", eventId);
  if (loadedUpdatedAt) query = query.eq("updated_at", loadedUpdatedAt);
  const { data, error } = await query.select(COLUMNS).maybeSingle();
  if (error) throw error;
  if (data) return data;
  const { data: current, error: currentError } = await client
    .from("event_locations")
    .select(COLUMNS)
    .eq("id", locationId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (currentError) throw currentError;
  if (!current) throw new Error(LOCATION_GONE_ERROR);
  throw new StaleError(current);
}

export async function deleteLocation(eventId: string, locationId: string): Promise<void> {
  const client = createServiceRoleClient();
  const { error } = await client.from("event_locations").delete().eq("id", locationId).eq("event_id", eventId);
  if (error) throw error;
}
