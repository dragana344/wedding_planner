import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { MAX_LIST_ROWS, selectAllPages } from "@/lib/list-bound";
import { guestMenuMeals, isGuestDone, menuSplitFits, NO_MEAL_OVER_CHILDREN_ERROR, validateMenuCounts, type MenuCounts } from "@/lib/couple/guest-menus";
import { CHILDREN_OVER_PARTY_ERROR } from "@/lib/couple/rsvp-answer-view";
import { StaleError, isStale } from "@/lib/api/stale";
import { eventHasFeature } from "@/lib/entitlements/server";
import type { GuestSeatMap } from "@/lib/couple/guest-filters";

export type RsvpStatus = "invited" | "confirmed" | "declined" | "pending" | "later";
export type GuestSide = "bride" | "groom" | "shared";
/** 0211: 'all_day' guests see the whole programme; 'restaurant_only' guests only the restaurant items. */
export type GuestAttendance = "all_day" | "restaurant_only";
export type InvitationChannel = "whatsapp" | "viber" | "sms" | "email" | "link";

export interface Guest {
  id: string;
  event_id: string;
  full_name: string;
  phone: string | null;
  party_size: number;
  rsvp_status: RsvpStatus;
  notes: string | null;
  side: GuestSide | null;
  /** SEC-021: when the public invitation link last set this guest's answer. */
  rsvp_changed_via_link_at?: string | null;
  rsvp_previous_status?: RsvpStatus | null;
  /** Personal invite link token (`/invite/<slug>?g=<token>`, A1). */
  invite_token: string;
  email: string | null;
  children_count: number;
  /** How many of the party eat each of the event's menus (menu id -> count). */
  menu_counts: MenuCounts;
  allergies: string | null;
  rsvp_comment: string | null;
  invitation_sent_at: string | null;
  invitation_channel: InvitationChannel | null;
  /** Names of the people coming with the guest, from their answer (0179). */
  household_names?: string[];
  /** How many people the couple invited with this guest; an answer above it is flagged (0179). */
  invited_party_size?: number | null;
  /** Of `children_count`: children who eat no adult menu ("дете / без оброк", 0181). */
  no_meal_count?: number;
  /** Set when the venue changed the event's menus and this guest's split stopped fitting (0181). */
  menu_rechoose_at?: string | null;
  /**
   * 0202: the guest's version — moved by any change to the guest or their
   * menu split (not by sending bookkeeping). Sent back with an edit, so a
   * save made from an older version is refused.
   */
  updated_at?: string;
  /** 0223: when the last reminder email to this guest failed (cleared once one goes out); null if none failed. */
  reminder_failed_at?: string | null;
  /**
   * 0209: the couple typed this guest in by hand ("Рачно додаден гост"); false
   * for a guest imported from a file or who answered through the shared
   * link ("дигитален").
   */
  added_manually?: boolean;
  /** 0211: with the couple all day, or only at the restaurant (decides which agenda items the invitation shows). */
  attendance?: GuestAttendance;
  /** 0229: free-text group / family name ("Семејство Петровски"); null when the guest is in none. Never on the public invitation. */
  group_name?: string | null;
}

export interface GuestInput {
  full_name: string;
  phone: string | null;
  party_size: number;
  notes: string | null;
  side: GuestSide | null;
  email?: string | null;
  invited_party_size?: number | null;
  /** Left out = unchanged on an edit, 'all_day' on a new guest. */
  attendance?: GuestAttendance;
  /** Left out = unchanged on an edit; '' / spaces / null clear it. Normalised on write (`normalizeGroupName`). */
  group_name?: string | null;
}

export interface GuestStats {
  total: number;
  confirmed: number;
  declined: number;
  pending: number;
  invited: number;
  /** "I'll answer later" (A2). */
  later: number;
  totalAttending: number;
  /** Of `totalAttending`. */
  childrenAttending: number;
  /**
   * 0181: of the done, confirmed guests' children, those eating no adult menu
   * — the kitchen's "Деца без оброк" line, next to `menus`.
   */
  noMeal: number;
  /** 0181: confirmed guests who must choose their menus again after the venue changed the event's menus. */
  menuRechoose: number;
  /** The event's menus with the number of confirmed guests eating each (the kitchen's totals). */
  menus: { id: string; name: string; count: number }[];
  /** Guests the couple still has to hear from or finish choosing menus for, by name. */
  /**
   * Guests without a final answer. `people` (0182) is how many they are
   * likely to be — the confirmed party, else "поканети: N", else the party
   * size — what the menu-numbers estimate is prefilled from.
   */
  notDone: { id: string; full_name: string; people?: number }[];
  invitationsSent: number;
  /**
   * Done, confirmed guests' allergy notes, grouped by the menu they chose —
   * the raw material for the couple's own summary (or the venue's fallback
   * when the couple doesn't write one). Never combines or parses the text
   * itself; menus with no notes are left out.
   */
  allergyNotes: AllergyMenuGroup[];
}

export type AllergyMenuGroup = { menuId: string; menuName: string; notes: { guestId: string; guestName: string; text: string }[] };

/** Where a guest sits, from the seating plan (Session 3's `guest_seat()`). */
export interface GuestSeat {
  table_label: string | null;
  seat_number: number | null;
  room_name: string | null;
}

export const GROUP_NAME_MAX = 60;

/** Trims, collapses inner whitespace, '' -> null, cuts to 60. `undefined` stays `undefined` (= leave unchanged). */
export function normalizeGroupName(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const clean = value.replace(/\s+/g, " ").trim().slice(0, GROUP_NAME_MAX).trim();
  return clean === "" ? null : clean;
}

/** `input` with its group name normalised (and left out when it was left out). */
function withGroup<T extends { group_name?: string | null }>(input: T): T {
  if (input.group_name === undefined) return input;
  return { ...input, group_name: normalizeGroupName(input.group_name) };
}

// One literal (not concatenated) so supabase-js can type the rows.
export const GUEST_COLUMNS =
  "id, event_id, full_name, phone, party_size, rsvp_status, notes, side, rsvp_changed_via_link_at, rsvp_previous_status, invite_token, email, children_count, allergies, rsvp_comment, invitation_sent_at, invitation_channel, household_names, invited_party_size, no_meal_count, menu_rechoose_at, updated_at, reminder_failed_at, added_manually, attendance, group_name, event_guest_menu_counts(menu_template_id, count)";

type GuestRow = Omit<Guest, "menu_counts"> & { event_guest_menu_counts: { menu_template_id: string; count: number }[] | null };

/** A guest row as selected with `GUEST_COLUMNS`, with its menu counts as a map. */
export function toGuest(row: GuestRow): Guest {
  const { event_guest_menu_counts, ...guest } = row;
  const menu_counts: MenuCounts = {};
  for (const c of event_guest_menu_counts ?? []) menu_counts[c.menu_template_id] = c.count;
  return { ...guest, menu_counts };
}

export async function listGuests(eventId: string): Promise<Guest[]> {
  const client = createServiceRoleClient();
  // Every guest, page by page: the menu numbers (getGuestStats) count them all.
  const rows = await selectAllPages(
    (from, to) => client.from("event_guests").select(GUEST_COLUMNS).eq("event_id", eventId).order("created_at").order("id").range(from, to),
    "event_guests",
  );
  return (rows as unknown as GuestRow[]).map(toGuest);
}

/** What the couple can say about a guest they add by hand (pack D): coming, not coming, or not yet known ("pending", as before). */
export type AddGuestStatus = Extract<RsvpStatus, "confirmed" | "declined" | "pending">;

/**
 * The couple's own "Нов гостин": marked as added by hand (0209) and, when the
 * couple already knows, with the answer they chose.
 */
export async function addGuest(eventId: string, input: GuestInput & { rsvp_status?: AddGuestStatus }): Promise<Guest> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_guests")
    .insert({ event_id: eventId, ...withGroup(input), added_manually: true })
    .select(GUEST_COLUMNS)
    .single();
  if (error) throw error;
  return toGuest(data as unknown as GuestRow);
}

export const MENUS_OVER_PARTY_ERROR = "Менијата се избрани за повеќе лица од новиот број — поправете ги во „Внеси одговор“.";

export const GUEST_GONE_ERROR = "Гостинот повеќе не постои.";

/**
 * The couple's plain edit. A smaller party may not leave more children, or a
 * bigger menu split, than people (0181): a confirmed guest's split has to be
 * fixed through their answer first; anyone else's no longer fits, so it goes.
 *
 * Group D decision 3: `loadedUpdatedAt` is the guest's `updated_at` when the
 * form opened. The save lands only on that version — the check is part of
 * the UPDATE itself, so two saves at the same moment can't both pass —
 * otherwise a StaleError carries the guest as they are now.
 */
export async function updateGuest(eventId: string, guestId: string, input: GuestInput, loadedUpdatedAt?: string | null): Promise<Guest> {
  const client = createServiceRoleClient();
  const current = await getGuest(eventId, guestId);
  if (isStale(loadedUpdatedAt, current.updated_at)) throw new StaleError(current);
  if (input.party_size < current.children_count) throw new Error(CHILDREN_OVER_PARTY_ERROR);
  const split = Object.values(current.menu_counts).reduce((sum, n) => sum + n, 0) + (current.no_meal_count ?? 0);
  const dropSplit = split > input.party_size;
  if (dropSplit && current.rsvp_status === "confirmed") throw new Error(MENUS_OVER_PARTY_ERROR);

  let query = client.from("event_guests").update(withGroup(input)).eq("id", guestId).eq("event_id", eventId);
  if (loadedUpdatedAt) query = query.eq("updated_at", loadedUpdatedAt);
  const { data, error } = await query.select(GUEST_COLUMNS).maybeSingle();
  if (error) throw error;
  if (!data) {
    // Nothing was written: the guest changed between the read above and the save, or is gone.
    const { data: now, error: nowError } = await client.from("event_guests").select(GUEST_COLUMNS).eq("id", guestId).eq("event_id", eventId).maybeSingle();
    if (nowError) throw nowError;
    if (!now) throw new Error(GUEST_GONE_ERROR);
    throw new StaleError(toGuest(now as unknown as GuestRow));
  }
  if (!dropSplit) return toGuest(data as unknown as GuestRow);
  // After the save, so a refused one leaves the split alone.
  await replaceGuestMenuCounts(guestId, {});
  return getGuest(eventId, guestId);
}

export async function updateGuestStatus(eventId: string, guestId: string, status: RsvpStatus): Promise<Guest> {
  const client = createServiceRoleClient();
  // Scoped by event: another event's guest is never touched (nor their counts).
  const { data: touched, error: updateError } = await client
    .from("event_guests")
    .update({ rsvp_status: status })
    .eq("id", guestId)
    .eq("event_id", eventId)
    .select("id");
  if (updateError) throw updateError;
  if (!touched || touched.length === 0) throw new Error("Гостинот не е пронајден.");
  // 0181: the menu choice stays whatever the answer — it is only left out of
  // the totals while the guest isn't confirmed, and counts again if they
  // confirm with the same party.
  return getGuest(eventId, guestId);
}

export async function getGuest(eventId: string, guestId: string): Promise<Guest> {
  const client = createServiceRoleClient();
  const { data, error } = await client.from("event_guests").select(GUEST_COLUMNS).eq("id", guestId).eq("event_id", eventId).single();
  if (error) throw error;
  return toGuest(data as unknown as GuestRow);
}

/** The couple's "Поканети лица" for a guest (null clears it). */
export async function updateGuestInvited(eventId: string, guestId: string, invited: number | null): Promise<Guest> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_guests")
    .update({ invited_party_size: invited })
    .eq("id", guestId)
    .eq("event_id", eventId)
    .select(GUEST_COLUMNS)
    .single();
  if (error) throw error;
  return toGuest(data as unknown as GuestRow);
}

export async function eventMenuIds(eventId: string): Promise<string[]> {
  const client = createServiceRoleClient();
  const { data, error } = await client.from("event_menu_templates").select("menu_template_id").eq("event_id", eventId);
  if (error) throw error;
  return (data ?? []).map((r) => r.menu_template_id);
}

export const GUEST_NOT_CONFIRMED_ERROR = "Гостинот не е потврден.";

/**
 * Replaces the guest's stored menu split with `counts` (already validated; {}
 * clears it, and the no-meal children with it). Only what differs is written
 * — the menus no longer in the split go, the rest are upserted — so saving
 * the split it already has leaves the guest's `updated_at` alone (0204).
 */
export async function replaceGuestMenuCounts(guestId: string, counts: MenuCounts, noMeal = 0): Promise<void> {
  const client = createServiceRoleClient();
  const { error: noMealError } = await client.from("event_guests").update({ no_meal_count: noMeal }).eq("id", guestId);
  if (noMealError) throw noMealError;
  const rows = Object.entries(counts).map(([menu_template_id, count]) => ({ guest_id: guestId, menu_template_id, count }));
  let gone = client.from("event_guest_menu_counts").delete().eq("guest_id", guestId);
  if (rows.length > 0) gone = gone.not("menu_template_id", "in", `(${rows.map((r) => r.menu_template_id).join(",")})`);
  const { error: deleteError } = await gone;
  if (deleteError) throw deleteError;
  if (rows.length > 0) {
    const { error: upsertError } = await client.from("event_guest_menu_counts").upsert(rows, { onConflict: "guest_id,menu_template_id" });
    if (upsertError) throw upsertError;
  }
}

/**
 * Replaces how a confirmed guest's party splits across the event's menus.
 * Checked against the event's menus and the guest's current party size
 * (`validateMenuCounts`); returns the updated guest.
 */
export async function setGuestMenuCounts(eventId: string, guestId: string, counts: MenuCounts, noMeal?: number): Promise<Guest> {
  const guest = await getGuest(eventId, guestId);
  if (guest.rsvp_status !== "confirmed") throw new Error(GUEST_NOT_CONFIRMED_ERROR);
  const meals = noMeal ?? guest.no_meal_count ?? 0;
  if (meals > guest.children_count) throw new Error(NO_MEAL_OVER_CHILDREN_ERROR);
  const checked = validateMenuCounts(await eventMenuIds(eventId), guest.party_size, counts, meals);
  if (!checked.ok) throw new Error(checked.error);

  await replaceGuestMenuCounts(guestId, checked.counts, meals);
  return getGuest(eventId, guestId);
}

/**
 * 0181: after the venue changed the event's menus (one taken off, or a second
 * one added), marks the confirmed guests whose split no longer fits — the
 * couple's "N гости треба повторно да изберат мени". Nothing is assigned for
 * them: going from one menu to two, nobody's choice is guessed.
 */
export async function flagGuestsToRechooseMenus(eventId: string): Promise<number> {
  const [guests, menuIds] = await Promise.all([listGuests(eventId), eventMenuIds(eventId)]);
  if (menuIds.length < 2) return 0;
  const ids = guests.filter((g) => g.rsvp_status === "confirmed" && !menuSplitFits(g, menuIds)).map((g) => g.id);
  if (ids.length === 0) return 0;
  const { error } = await createServiceRoleClient()
    .from("event_guests")
    .update({ menu_rechoose_at: new Date().toISOString() })
    .eq("event_id", eventId)
    .in("id", ids);
  if (error) throw error;
  return ids.length;
}

/**
 * One atomic update: every guest of the event whose group is exactly
 * `groupName` gets `attendance`; returns how many rows changed. `updated_at`
 * moves through the table's touch trigger (as for a single edit). Like the
 * single attendance edit, it does not move the venue's numbers, so the caller
 * raises no numbers-change mark.
 */
export async function setGroupAttendance(eventId: string, groupName: string, attendance: GuestAttendance): Promise<number> {
  const { data, error } = await createServiceRoleClient()
    .from("event_guests")
    .update({ attendance })
    .eq("event_id", eventId)
    .eq("group_name", groupName)
    .select("id");
  if (error) throw error;
  return (data ?? []).length;
}

export async function updateGuestSide(eventId: string, guestId: string, side: GuestSide | null): Promise<Guest> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_guests")
    .update({ side })
    .eq("id", guestId)
    .eq("event_id", eventId)
    .select(GUEST_COLUMNS)
    .single();
  if (error) throw error;
  return toGuest(data as unknown as GuestRow);
}

/**
 * Deletes the guest. Their answer history goes with them (0184: the answers'
 * guest link cascades) — it held their personal data with nothing left to
 * show it on. Answers still waiting in "Да се провери" belong to no guest
 * and stay until resolved or the event is erased.
 */
export async function deleteGuest(eventId: string, guestId: string): Promise<void> {
  const client = createServiceRoleClient();
  const { error } = await client.from("event_guests").delete().eq("id", guestId).eq("event_id", eventId);
  if (error) throw error;
}

/** How many skipped names an import answers with; the rest are only counted ("и уште N"). */
export const IMPORT_SKIPPED_NAMES_MAX = 30;

/** One guest from a CSV the couple uploads (see `parseGuestCsv`). */
export interface GuestImportInput {
  full_name: string;
  phone: string | null;
  email: string | null;
  side: GuestSide | null;
  party_size: number;
  /** 0181: optional "Деца" column, never more than the party. */
  children_count?: number;
  /** 0211: left out = 'all_day' (the column's default). */
  attendance?: GuestAttendance;
  /** 0229: the CSV's group / family column (normalised on write). */
  group_name?: string | null;
}

/**
 * Adds uploaded guests in one insert (A20). A name already on the list (or
 * repeated in the file) is skipped, so uploading the same file twice adds
 * nobody twice. Refuses, adding nothing, past the list bound. The skipped
 * names come back (group D decision 5e) so the couple can check them — the
 * first IMPORT_SKIPPED_NAMES_MAX, in the file's order; `skipped` counts all.
 */
export async function importGuests(
  eventId: string,
  rows: GuestImportInput[],
): Promise<{ imported: number; skipped: number; skippedNames: string[] }> {
  const existing = await listGuests(eventId);
  const seen = new Set(existing.map((g) => g.full_name.trim().toLowerCase()));
  const skippedNames: string[] = [];
  const fresh = rows.filter((r) => {
    const key = r.full_name.trim().toLowerCase();
    if (seen.has(key)) {
      skippedNames.push(r.full_name.trim());
      return false;
    }
    seen.add(key);
    return true;
  });
  if (existing.length + fresh.length > MAX_LIST_ROWS) {
    throw new Error(`Листата може да има најмногу ${MAX_LIST_ROWS} гости.`);
  }
  if (fresh.length > 0) {
    const client = createServiceRoleClient();
    const { error } = await client
      .from("event_guests")
      .insert(fresh.map((r) => ({ event_id: eventId, ...withGroup(r), full_name: r.full_name.trim() })), { defaultToNull: false });
    if (error) throw error;
  }
  return { imported: fresh.length, skipped: skippedNames.length, skippedNames: skippedNames.slice(0, IMPORT_SKIPPED_NAMES_MAX) };
}

export async function getGuestStats(eventId: string): Promise<GuestStats> {
  const [guests, menuIds, menuNames] = await Promise.all([listGuests(eventId), eventMenuIds(eventId), getEventMenuNames(eventId)]);
  const attending = guests.filter((g) => g.rsvp_status === "confirmed");
  const done = attending.filter((g) => isGuestDone(g, menuIds));
  // One menu: nothing to choose, so every confirmed party eats it (but its
  // no-meal children). Only guests who are done count: partial or stale
  // choices are left out — and so is anyone not confirmed, whose kept
  // choice (0181) waits in case they confirm again.
  const menus = menuNames.map(({ id, name }) => ({
    id,
    name,
    count: done.reduce((sum, g) => sum + guestMenuMeals(g, id, menuIds), 0),
  }));
  const noteWorthy = attending.filter((g) => isGuestDone(g, menuIds) && g.allergies && g.allergies.trim());
  const allergyNotes: AllergyMenuGroup[] = menus
    .map(({ id, name }) => ({
      menuId: id,
      menuName: name,
      // Single menu: every done, confirmed guest is on it, same as `count` above.
      notes: noteWorthy
        .filter((g) => menuIds.length === 1 || (g.menu_counts[id] ?? 0) > 0)
        .map((g) => ({ guestId: g.id, guestName: g.full_name, text: g.allergies!.trim() })),
    }))
    .filter((g) => g.notes.length > 0);

  return {
    total: guests.length,
    confirmed: attending.length,
    declined: guests.filter((g) => g.rsvp_status === "declined").length,
    pending: guests.filter((g) => g.rsvp_status === "pending").length,
    invited: guests.filter((g) => g.rsvp_status === "invited").length,
    later: guests.filter((g) => g.rsvp_status === "later").length,
    totalAttending: attending.reduce((sum, g) => sum + g.party_size, 0),
    childrenAttending: attending.reduce((sum, g) => sum + g.children_count, 0),
    noMeal: menuIds.length > 0 ? done.reduce((sum, g) => sum + (g.no_meal_count ?? 0), 0) : 0,
    menuRechoose: menuIds.length > 1 ? attending.filter((g) => g.menu_rechoose_at && !menuSplitFits(g, menuIds)).length : 0,
    menus,
    notDone: guests
      .filter((g) => !isGuestDone(g, menuIds))
      .map((g) => ({ id: g.id, full_name: g.full_name, people: g.rsvp_status === "confirmed" ? g.party_size : (g.invited_party_size ?? g.party_size) }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name, "mk")),
    invitationsSent: guests.filter((g) => g.invitation_sent_at !== null).length,
    allergyNotes,
  };
}

/** The event's menus (id, name) by name then id. */
export async function getEventMenuNames(eventId: string): Promise<{ id: string; name: string }[]> {
  const client = createServiceRoleClient();
  const { data, error } = await client.from("event_menu_templates").select("menu_templates(id, name)").eq("event_id", eventId);
  if (error) throw error;
  type T = { id: string; name: string };
  return ((data ?? []) as unknown as { menu_templates: T | T[] | null }[])
    .map((l) => (Array.isArray(l.menu_templates) ? l.menu_templates[0] : l.menu_templates))
    .filter((t): t is T => Boolean(t))
    .sort((a, b) => a.name.localeCompare(b.name, "mk") || a.id.localeCompare(b.id));
}

const SEAT_PAGES_MAX = 20;

/**
 * Where every seated guest sits, for the list's table filter and the print
 * and Excel exports: one bounded read of the seating assignments plus the
 * table labels of the rooms they are in (prefixed with the room's name when the
 * seats span several rooms). Empty when the seating plan is not
 * there (or `guest_seat`'s sibling function is missing). A table with no
 * label is "Маса N", as everywhere else.
 */
export async function listGuestSeats(eventId: string): Promise<GuestSeatMap> {
  const client = createServiceRoleClient();
  // One row per chair, so a big event can pass the API's page size: read every
  // page (ordered, so the pages line up) rather than cut the list silently.
  type SeatRow = { guest_id: string | null; room_id: string; layout_element_id: string; seat_number: number };
  const rows: SeatRow[] = [];
  for (let page = 0; page < SEAT_PAGES_MAX; page++) {
    const { data, error } = await client
      .from("event_seat_assignments")
      .select("guest_id, room_id, layout_element_id, seat_number")
      .eq("event_id", eventId)
      .not("guest_id", "is", null)
      .order("id")
      .range(page * MAX_LIST_ROWS, (page + 1) * MAX_LIST_ROWS - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < MAX_LIST_ROWS) break;
  }
  rows.sort((a, b) => a.seat_number - b.seat_number);
  const roomIds = [...new Set(rows.map((r) => r.room_id))];
  const [roomNames, results] = await Promise.all([
    roomIds.length > 1 ? client.from("rooms").select("id, name").in("id", roomIds) : Promise.resolve({ data: [], error: null }),
    Promise.all(roomIds.map((roomId) => client.rpc("event_room_tables", { p_event_id: eventId, p_room_id: roomId }))),
  ]);
  if (roomNames.error) throw roomNames.error;
  const roomName = new Map((roomNames.data ?? []).map((r) => [r.id, r.name]));
  const labels = new Map<string, string>();
  results.forEach((result, i) => {
    if (result.error) {
      if (MISSING_FUNCTION.has(result.error.code)) return;
      throw result.error;
    }
    // "Маса 1" is numbered per room, so with several rooms the room is part of the name.
    const prefix = roomIds.length > 1 ? `${roomName.get(roomIds[i]) ?? "Сала"}: ` : "";
    for (const t of (result.data ?? []) as { element_id: string; label: string | null; ord: number }[]) {
      labels.set(t.element_id, `${prefix}${t.label ?? `Маса ${t.ord}`}`);
    }
  });
  const map: GuestSeatMap = {};
  for (const r of rows) {
    const table = labels.get(r.layout_element_id);
    if (!table || !r.guest_id) continue;
    (map[r.guest_id] ??= []).push({ table, seat: r.seat_number });
  }
  return map;
}

/** `listGuestSeats` when the event's package includes seating, else nobody is seated. */
export async function loadGuestSeats(eventId: string): Promise<GuestSeatMap> {
  return (await eventHasFeature(eventId, "seating")) ? listGuestSeats(eventId) : {};
}

/** Postgres/PostgREST codes for "no such function": seating has not shipped `guest_seat()` yet. */
const MISSING_FUNCTION = new Set(["PGRST202", "42883"]);

/**
 * The guest's table and seat, or null when unseated, not this event's guest,
 * or the seating plan does not provide `guest_seat()` (yet).
 */
export async function getGuestSeat(eventId: string, guestId: string): Promise<GuestSeat | null> {
  const client = createServiceRoleClient();
  const { data: guest, error: guestError } = await client
    .from("event_guests")
    .select("id")
    .eq("id", guestId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (guestError) throw guestError;
  if (!guest) return null;

  const { data, error } = await client.rpc("guest_seat", { p_guest_id: guestId });
  if (error) {
    if (MISSING_FUNCTION.has(error.code)) return null;
    throw error;
  }
  const rows = (data ?? []) as GuestSeat[];
  return rows[0] ?? null;
}
