import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { MAX_LIST_ROWS, checkListBound } from "@/lib/list-bound";
import { StaleError } from "@/lib/api/stale";

export interface AgendaItem {
  id: string;
  event_id: string;
  time: string | null;
  title: string;
  location: string | null;
  /** 0156: where it takes place — street address and a map link. */
  address: string | null;
  map_url: string | null;
  notes: string | null;
  sort_order: number;
  /** 0211: a file in the private event-media bucket (`<event>/agenda/<id>.<ext>`); read only through the couple's photo route. */
  photo_path: string | null;
  /** 0211: 'restaurant' = every guest sees it; 'all_day' = only guests who are with the couple all day. */
  audience: "restaurant" | "all_day";
  /** 0202: the item's version — sent back with an edit, so a stale save is refused. Reordering does not move it. */
  updated_at?: string;
}

export interface AgendaItemInput {
  time: string | null;
  title: string;
  location: string | null;
  address: string | null;
  map_url: string | null;
  notes: string | null;
  /** Left out = 'restaurant' on a new item, unchanged on an edit. */
  audience?: "restaurant" | "all_day";
}

export const COLUMNS = "id, event_id, time, title, location, address, map_url, notes, sort_order, photo_path, audience, updated_at";

export const AGENDA_ITEM_GONE_ERROR = "Ставката повеќе не постои.";

export async function listAgendaItems(eventId: string): Promise<AgendaItem[]> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_agenda_items")
    .select(COLUMNS)
    .eq("event_id", eventId)
    .order("sort_order")
    // Tie-break so rows that share a sort_order still list in a stable order.
    .order("created_at")
    .order("id")
    .limit(MAX_LIST_ROWS);
  if (error) throw error;
  return checkListBound(data, "event_agenda_items");
}

export async function addAgendaItem(eventId: string, input: AgendaItemInput): Promise<AgendaItem> {
  const client = createServiceRoleClient();
  const existing = await listAgendaItems(eventId);
  // A timed item goes in front of the first item that starts later, so the
  // programme guests see reads in order without the couple re-sorting it.
  // Items without a time, and anything the couple moved by hand, stay put.
  const later = input.time ? existing.find((item) => item.time !== null && item.time.slice(0, 5) > input.time!.slice(0, 5)) : undefined;
  const last = existing[existing.length - 1];
  const sortOrder = later ? later.sort_order : last ? last.sort_order + 1 : 0;
  if (later) {
    // Make room from the end backwards, one row at a time.
    for (const item of existing.filter((i) => i.sort_order >= later.sort_order).reverse()) {
      const { error: shiftError } = await client
        .from("event_agenda_items")
        .update({ sort_order: item.sort_order + 1 })
        .eq("id", item.id)
        .eq("event_id", eventId);
      if (shiftError) throw shiftError;
    }
  }
  const { data, error } = await client
    .from("event_agenda_items")
    .insert({ event_id: eventId, ...input, sort_order: sortOrder })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

/**
 * Saves the item's own fields. `loadedUpdatedAt` is the `updated_at` the
 * edit form loaded: the save lands only on that version (checked in the same
 * statement), otherwise a StaleError carries the item as it is now.
 */
export async function updateAgendaItem(
  eventId: string,
  itemId: string,
  input: AgendaItemInput,
  loadedUpdatedAt?: string | null
): Promise<AgendaItem> {
  const client = createServiceRoleClient();
  let query = client.from("event_agenda_items").update(input).eq("id", itemId).eq("event_id", eventId);
  if (loadedUpdatedAt) query = query.eq("updated_at", loadedUpdatedAt);
  const { data, error } = await query.select(COLUMNS).maybeSingle();
  if (error) throw error;
  if (data) return data;
  const { data: current, error: currentError } = await client.from("event_agenda_items").select(COLUMNS).eq("id", itemId).eq("event_id", eventId).maybeSingle();
  if (currentError) throw currentError;
  if (!current) throw new Error(AGENDA_ITEM_GONE_ERROR);
  throw new StaleError(current);
}

export async function deleteAgendaItem(eventId: string, itemId: string): Promise<void> {
  const client = createServiceRoleClient();
  const { error } = await client
    .from("event_agenda_items")
    .delete()
    .eq("id", itemId)
    .eq("event_id", eventId);
  if (error) throw error;
}

export async function moveAgendaItem(
  eventId: string,
  itemId: string,
  direction: "up" | "down"
): Promise<AgendaItem[]> {
  const client = createServiceRoleClient();
  const items = await listAgendaItems(eventId);
  const idx = items.findIndex((i) => i.id === itemId);
  if (idx === -1) throw new Error("Agenda item not found.");
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= items.length) return items;

  const ids = items.map((i) => i.id);
  [ids[idx], ids[swapIdx]] = [ids[swapIdx], ids[idx]];
  // Renumbers every row in one statement (0154), so duplicate sort_orders
  // can't make a move a no-op.
  const { error } = await client.rpc("reorder_agenda_items", { p_event_id: eventId, p_item_ids: ids });
  if (error) throw error;

  return listAgendaItems(eventId);
}
