import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";
import { todayIn } from "@/lib/date";

export interface MenuTemplate {
  id: string;
  venue_id: string;
  name: string;
  description: string | null;
}

/** Every item is an event dish ("Мени" in the UI) — this app has no
 * day-to-day restaurant menu to distinguish it from. `tiers` stays an array
 * of exactly `["special"]` for now rather than a plain boolean/enum, so a
 * future second tag doesn't need another schema migration. */
export type MenuItemTier = "special";

export interface MenuItem {
  id: string;
  venue_id: string;
  tiers: MenuItemTier[];
  course: "starter" | "main" | "dessert" | "other";
  name: string;
  allergen_tags: string[];
  is_vegetarian: boolean;
  is_vegan: boolean;
  price: number | null;
  photo_path: string | null;
}

export interface MenuItemInput {
  venue_id: string;
  tiers: MenuItemTier[];
  course: MenuItem["course"];
  name: string;
  allergen_tags: string[];
  is_vegetarian: boolean;
  is_vegan: boolean;
  price: number | null;
}

export interface MenuItemUpdateInput {
  tiers: MenuItemTier[];
  course: MenuItem["course"];
  name: string;
  allergen_tags: string[];
  is_vegetarian: boolean;
  is_vegan: boolean;
  price: number | null;
  photo_path?: string | null;
}

const MENU_ITEM_COLUMNS =
  "id, venue_id, tiers, course, name, allergen_tags, is_vegetarian, is_vegan, price, photo_path";

const MENU_ITEM_PHOTOS_BUCKET = "menu-item-photos";
const PHOTO_CACHE_SECONDS = "31536000";

export function getMenuItemPhotoUrl(photoPath: string | null): string | null {
  if (!photoPath) return null;
  const { data } = resolveSupabaseClient()
    .storage.from(MENU_ITEM_PHOTOS_BUCKET)
    .getPublicUrl(photoPath);
  return data.publicUrl;
}

export async function uploadMenuItemPhoto(
  venueId: string,
  itemId: string,
  file: File,
): Promise<string> {
  const extension = file.name.split(".").pop() ?? "jpg";
  const path = `${venueId}/${itemId}-${Date.now()}.${extension}`;
  const { error } = await resolveSupabaseClient()
    .storage.from(MENU_ITEM_PHOTOS_BUCKET)
    // Each upload gets a new path, so the file never changes: cache it for a year (PERF-001).
    .upload(path, file, { upsert: true, cacheControl: PHOTO_CACHE_SECONDS });
  if (error) throw error;
  return path;
}

export async function listMenuTemplates(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<MenuTemplate[]> {
  const { data, error } = await client
    .from("menu_templates")
    .select("id, venue_id, name, description")
    .eq("venue_id", venueId)
    .is("event_id", null)
    // 0181: an archived package stays only on the events that use it.
    .is("archived_at", null)
    .order("name");
  if (error) throw error;
  return data;
}

/** Every template plus its composed items, in one call — used wherever a
 * menu's full contents need to be displayed (not just its name). */
export async function listMenuTemplatesWithItems(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<(MenuTemplate & { items: MenuItem[] })[]> {
  const { data, error } = await client
    .from("menu_templates")
    .select(
      `id, venue_id, name, description, menu_template_items(menu_items(${MENU_ITEM_COLUMNS}))`,
    )
    .eq("venue_id", venueId)
    .is("event_id", null)
    // 0181: an archived package stays only on the events that use it.
    .is("archived_at", null)
    .order("name");
  if (error) throw error;

  return (data ?? []).map((template) => ({
    id: template.id,
    venue_id: template.venue_id,
    name: template.name,
    description: template.description,
    items: (
      (template.menu_template_items ?? []) as unknown as {
        menu_items: MenuItem | null;
      }[]
    )
      .map((link) => link.menu_items)
      .filter((item): item is MenuItem => item !== null),
  }));
}

export const MENU_DISH_NOT_OURS_ERROR = "Едно или повеќе јадења не се од овој локал.";

export type MenuTemplateSaved = {
  template: MenuTemplate;
  /** Name, description and dish names before the save; null for a new package (for the audit row). */
  before: { name: string; description: string | null; dishes: string[] } | null;
  dishes: string[];
};

async function dishNames(venueId: string, itemIds: string[], client: SupabaseClient): Promise<string[]> {
  const unique = Array.from(new Set(itemIds));
  if (unique.length === 0) return [];
  const { data, error } = await client.from("menu_items").select("id, name").eq("venue_id", venueId).in("id", unique);
  if (error) throw error;
  if ((data ?? []).length !== unique.length) throw new Error(MENU_DISH_NOT_OURS_ERROR);
  return (data ?? []).map((d) => d.name as string).sort();
}

/**
 * POST /api/venue/menus/templates and PATCH .../templates/[id] (manager,
 * service role since 0190): a standard package's name, description and
 * dishes, saved together. A new package that then fails on its dishes is
 * removed again. Null when `templateId` isn't one of this venue's packages.
 */
export async function saveMenuTemplate(
  venueId: string,
  templateId: string | null,
  input: { name: string; description: string | null; itemIds: string[] },
  client: SupabaseClient,
): Promise<MenuTemplateSaved | null> {
  const dishes = await dishNames(venueId, input.itemIds, client);
  let before: MenuTemplateSaved["before"] = null;
  if (templateId) {
    const { data, error } = await client
      .from("menu_templates")
      .select("id, name, description, menu_template_items(menu_items(name))")
      .eq("id", templateId)
      .eq("venue_id", venueId)
      .is("event_id", null)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const links = (data.menu_template_items ?? []) as unknown as { menu_items: { name: string } | null }[];
    before = {
      name: data.name,
      description: data.description,
      dishes: links.flatMap((l) => (l.menu_items ? [l.menu_items.name] : [])).sort(),
    };
  }
  const fields = { name: input.name, description: input.description };
  const { data: template, error } = templateId
    ? await client.from("menu_templates").update(fields).eq("id", templateId).select("id, venue_id, name, description").single()
    : await client.from("menu_templates").insert({ venue_id: venueId, ...fields }).select("id, venue_id, name, description").single();
  if (error) throw error;
  try {
    await setMenuTemplateItems(template.id, input.itemIds, client);
  } catch (err) {
    if (!templateId) await client.from("menu_templates").delete().eq("id", template.id);
    throw err;
  }
  return { template, before, dishes };
}

/**
 * How many events use a package (it is linked in event_menu_templates),
 * split by the event date against the venue's today. Deleting a package any
 * event uses archives it instead (0181), so those events keep it.
 */
export async function countEventsUsingTemplate(
  templateId: string,
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<{ upcoming: number; past: number }> {
  const { data, error } = await client
    .from("event_menu_templates")
    .select("event_id, events!inner(event_date)")
    .eq("menu_template_id", templateId);
  if (error) throw error;
  const today = todayIn();
  const upcoming = new Set<string>();
  const past = new Set<string>();
  for (const row of data ?? []) {
    const event = (Array.isArray(row.events) ? row.events[0] : row.events) as { event_date: string } | undefined;
    if (!event) continue;
    (event.event_date >= today ? upcoming : past).add(row.event_id as string);
  }
  return { upcoming: upcoming.size, past: past.size };
}

/** The delete confirmation for a package events use: it stays on them (0181). */
export function packageInEventsMessage(count: number): string {
  return count === 1
    ? "Пакетот се користи во 1 настан — таму останува (со изборот на гостите), но нема да се нуди за нови настани."
    : `Пакетот се користи во ${count} настани — таму останува (со изборот на гостите), но нема да се нуди за нови настани.`;
}

/**
 * Takes a package off the venue's list. One that any event uses — upcoming
 * or past — is archived instead of deleted (0181): the event keeps the menu
 * and the guests keep their choice of it; only changing the event's own menus
 * takes it off an event. One nobody uses is deleted. Returns which it was,
 * or null when it isn't one of this venue's packages. Runs in DELETE
 * /api/venue/menus/templates/[id] (manager, service role): staff can't
 * delete packages from the browser since 0189.
 */
export async function deleteMenuTemplate(
  venueId: string,
  templateId: string,
  client: SupabaseClient,
): Promise<"archived" | "deleted" | null> {
  const { data: template, error: findError } = await client
    .from("menu_templates")
    .select("id")
    .eq("id", templateId)
    .eq("venue_id", venueId)
    .is("event_id", null)
    .maybeSingle();
  if (findError) throw findError;
  if (!template) return null;
  const { upcoming, past } = await countEventsUsingTemplate(templateId, client);
  const { error } =
    upcoming + past > 0
      ? await client.from("menu_templates").update({ archived_at: new Date().toISOString() }).eq("id", templateId)
      : await client.from("menu_templates").delete().eq("id", templateId);
  if (error) throw error;
  return upcoming + past > 0 ? "archived" : "deleted";
}

/** The venue's archived packages (0181), newest archived first — listed so a package can be restored. */
export async function listArchivedMenuTemplates(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<{ id: string; name: string; archived_at: string }[]> {
  const { data, error } = await client
    .from("menu_templates")
    .select("id, name, archived_at")
    .eq("venue_id", venueId)
    .is("event_id", null)
    .not("archived_at", "is", null)
    .order("archived_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as { id: string; name: string; archived_at: string }[];
}

/**
 * "Врати": an archived package goes back on the venue's list (offered for
 * new events again). POST /api/venue/menus/templates/[id]/restore (manager,
 * service role since 0190); its name, or null when it isn't this venue's
 * archived package.
 */
export async function restoreMenuTemplate(venueId: string, templateId: string, client: SupabaseClient): Promise<string | null> {
  const { data, error } = await client
    .from("menu_templates")
    .update({ archived_at: null })
    .eq("id", templateId)
    .eq("venue_id", venueId)
    .is("event_id", null)
    .not("archived_at", "is", null)
    .select("name")
    .maybeSingle();
  if (error) throw error;
  return data?.name ?? null;
}

export interface MenuTemplateWithItemCount extends MenuTemplate {
  itemCount: number;
  vegetarianCount: number;
}

export async function listMenuTemplatesWithItemCounts(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<MenuTemplateWithItemCount[]> {
  const { data, error } = await client
    .from("menu_templates")
    .select(
      "id, venue_id, name, description, menu_template_items(menu_items(is_vegetarian))",
    )
    .eq("venue_id", venueId)
    .is("event_id", null)
    // 0181: an archived package stays only on the events that use it.
    .is("archived_at", null)
    .order("name");
  if (error) throw error;

  return (data ?? []).map((template) => {
    const links = (template.menu_template_items ?? []) as unknown as {
      menu_items: { is_vegetarian: boolean } | null;
    }[];
    const items = links
      .map((l) => l.menu_items)
      .filter((i): i is { is_vegetarian: boolean } => i !== null);
    return {
      id: template.id,
      venue_id: template.venue_id,
      name: template.name,
      description: template.description,
      itemCount: items.length,
      vegetarianCount: items.filter((i) => i.is_vegetarian).length,
    };
  });
}

/** The venue's full item pool. */
export async function listMenuItems(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<MenuItem[]> {
  const { data, error } = await client
    .from("menu_items")
    .select(MENU_ITEM_COLUMNS)
    .eq("venue_id", venueId)
    .order("course")
    .order("name");
  if (error) throw error;
  return data;
}

/** The items currently composing one standard-package template. */
export async function listMenuTemplateItems(
  templateId: string,
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<MenuItem[]> {
  const { data, error } = await client
    .from("menu_template_items")
    .select(`menu_items(${MENU_ITEM_COLUMNS})`)
    .eq("menu_template_id", templateId);
  if (error) throw error;
  return ((data ?? []) as unknown as { menu_items: MenuItem }[]).map(
    (row) => row.menu_items,
  );
}

/**
 * Replaces a template's composed items wholesale — used by the drag-and-drop
 * package builder. One database call (0118): if any dish can't be added, the
 * package keeps its previous dishes instead of being left empty.
 */
export async function setMenuTemplateItems(
  templateId: string,
  menuItemIds: string[],
  // Service role only since 0190 (the manager routes and event custom menus).
  client: SupabaseClient,
): Promise<void> {
  const { error } = await client.rpc("replace_menu_template_items", {
    p_template_id: templateId,
    p_item_ids: menuItemIds,
  });
  if (error) throw error;
}

/** POST /api/venue/menus/items (manager, service role since 0190). */
export async function addMenuItem(input: MenuItemInput & { photo_path?: string | null }, client: SupabaseClient): Promise<MenuItem> {
  const { data, error } = await client.from("menu_items").insert(input).select(MENU_ITEM_COLUMNS).single();
  if (error) throw error;
  return data;
}

/** PATCH /api/venue/menus/items/[id] (manager, service role since 0190): the dish before and after; null when it isn't this venue's. */
export async function updateMenuItem(
  venueId: string,
  itemId: string,
  input: MenuItemUpdateInput,
  client: SupabaseClient,
): Promise<{ before: MenuItem; after: MenuItem } | null> {
  const { data: before, error: findError } = await client
    .from("menu_items")
    .select(MENU_ITEM_COLUMNS)
    .eq("id", itemId)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (findError) throw findError;
  if (!before) return null;
  const { data: after, error } = await client.from("menu_items").update(input).eq("id", itemId).select(MENU_ITEM_COLUMNS).single();
  if (error) throw error;
  return { before, after };
}

/** Removes a dish of this venue (DELETE /api/venue/menus/items/[id], manager, service role since 0189); its name, or null when it isn't this venue's. */
export async function deleteMenuItem(venueId: string, itemId: string, client: SupabaseClient): Promise<string | null> {
  const { data, error } = await client.from("menu_items").delete().eq("id", itemId).eq("venue_id", venueId).select("name");
  if (error) throw error;
  return (data ?? [])[0]?.name ?? null;
}

export type EventCustomMenu = MenuTemplate & {
  items: MenuItem[];
  event: { id: string; couple_names: string; event_date: string };
  /** The menu's guest count in the event's newest sent submission; null if none sent. */
  latestCount: number | null;
};

/** The venue's event-only menus with their event and dishes, by event date. */
export async function listEventCustomMenus(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<EventCustomMenu[]> {
  const { data, error } = await client
    .from("menu_templates")
    .select(
      `id, venue_id, name, description, event_id, events!event_id(id, couple_names, event_date), menu_template_items(menu_items(${MENU_ITEM_COLUMNS}))`,
    )
    .eq("venue_id", venueId)
    .not("event_id", "is", null);
  if (error) throw error;

  const rows = (data ?? []).flatMap((row) => {
    const event = (Array.isArray(row.events) ? row.events[0] : row.events) as
      EventCustomMenu["event"] | undefined;
    return event ? [{ row, event }] : [];
  });
  const eventIds = Array.from(new Set(rows.map((r) => r.event.id)));
  const latestByEvent = new Map<string, Record<string, number>>();
  if (eventIds.length > 0) {
    const { data: subs, error: subsError } = await client
      .from("event_menu_submissions")
      .select("event_id, counts, sent_at")
      .in("event_id", eventIds)
      .order("sent_at", { ascending: false });
    if (subsError) throw subsError;
    for (const sub of subs ?? []) {
      if (!latestByEvent.has(sub.event_id))
        latestByEvent.set(
          sub.event_id,
          (sub.counts ?? {}) as Record<string, number>,
        );
    }
  }

  return rows
    .map(({ row, event }) => ({
      id: row.id,
      venue_id: row.venue_id,
      name: row.name,
      description: row.description,
      items: (
        (row.menu_template_items ?? []) as unknown as {
          menu_items: MenuItem | null;
        }[]
      )
        .map((link) => link.menu_items)
        .filter((item): item is MenuItem => item !== null),
      event,
      latestCount: latestByEvent.get(event.id)?.[row.id] ?? null,
    }))
    .sort((a, b) => a.event.event_date.localeCompare(b.event.event_date));
}
