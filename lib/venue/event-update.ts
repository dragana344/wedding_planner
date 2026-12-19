import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";
import { parseCoupleContacts } from "@/lib/venue/event-contacts";
import { hasEventEnded, type EventTimes } from "@/lib/venue/event-end";
import { normalizeEventTypeLabel } from "@/lib/venue/event-display";
import { rethrowSpaceConflict } from "@/lib/venue/space";
import { PAID_BELOW_DEPOSIT_ERROR } from "@/lib/venue/event-finance";
import { RSVP_DEADLINE_AFTER_EVENT_ERROR } from "@/lib/rsvp-deadline";
import type { EventContactInfo, EventFinanceInfo, EventStatus, UpdateEventInput } from "@/lib/venue/event-types";

/** The venue's own shared packages, plus the event's own custom menus — never
 * another venue's menu or another event's custom one. */
export async function assertMenusAllowed(
  client: SupabaseClient,
  venueId: string,
  menuTemplateIds: string[],
  eventId: string | null
): Promise<void> {
  const unique = [...new Set(menuTemplateIds)];
  if (unique.length === 0) return;
  // 0181: an archived package is offered to no new event (one already on the event stays).
  let query = client.from("menu_templates").select("id").eq("venue_id", venueId).in("id", unique).is("archived_at", null);
  query = eventId ? query.or(`event_id.is.null,event_id.eq.${eventId}`) : query.is("event_id", null);
  const { data, error } = await query;
  if (error) throw error;
  if ((data ?? []).length !== unique.length) {
    throw new Error("Едно или повеќе менија не припаѓаат на овој локал.");
  }
}

/** Thrown by the gated-route write helpers below when the eventId/venueId
 * pair matched zero rows — a deleted event, or one from another venue — so
 * callers can report 404 instead of a false {ok:true}. */
export class EventNotFoundError extends Error {
  constructor() {
    super("Настанот не е пронајден.");
  }
}

/** Decision 4: once an event has ENDED (its end time, past midnight when
 * it runs into the next day — lib/venue/event-end.ts), the couple's
 * planning is closed for the venue too: the event's own details, halls and
 * menus (the full edit), seating, seating proposals, menu numbers and the
 * custom menu. Server-side, not just in the UI (security review finding:
 * this used to be enforced only by a `readOnly` prop). The venue's own
 * business stays open after the end: status (updateEventStatus), money
 * (updateEventFinance) and the couple's contact. Deleting the event and
 * erasing its personal data are not gated either. */
export class PastEventError extends Error {
  constructor() {
    super("Настанот заврши. Податоците за планирање повеќе не се менуваат; статусот и финансиите остануваат достапни.");
  }
}

export async function assertEventNotEnded(
  eventId: string,
  venueId: string,
  client: SupabaseClient,
  now: Date = new Date(),
): Promise<void> {
  const { data, error } = await client
    .from("events")
    .select("event_date, start_time, end_time")
    .eq("id", eventId)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new EventNotFoundError();
  if (hasEventEnded(data as EventTimes, now)) throw new PastEventError();
}

/** How long after creating it a wrongly dated (already past) event can still be moved. */
const WRONG_DATE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * T1.3: an event typed with a date that has already passed counts as ended
 * from its first minute, so the mistake could never be corrected. Its edit
 * stays open while the event is under a day old and nothing has happened on
 * it yet: no guest answer, nobody seated, no money taken.
 */
async function wrongDateFixable(eventId: string, venueId: string, client: SupabaseClient, now: Date): Promise<boolean> {
  const { data, error } = await client
    .from("events")
    .select("created_at, deposit_paid, amount_paid")
    .eq("id", eventId)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;
  if (!(now.getTime() - new Date(data.created_at).getTime() < WRONG_DATE_WINDOW_MS)) return false;
  if (Number(data.deposit_paid ?? 0) > 0 || Number(data.amount_paid ?? 0) > 0) return false;
  const counts = await Promise.all([
    client.from("event_rsvp_answers").select("event_id", { count: "exact", head: true }).eq("event_id", eventId),
    client.from("event_guests").select("id", { count: "exact", head: true }).eq("event_id", eventId).in("rsvp_status", ["confirmed", "declined", "later"]),
    client.from("event_seat_assignments").select("event_id", { count: "exact", head: true }).eq("event_id", eventId),
  ]);
  for (const c of counts) if (c.error) throw c.error;
  return counts.every((c) => (c.count ?? 0) === 0);
}

/** Decision 4: the status alone — open before and after the event (the
 * full edit closes once it has ended). Reopening a cancelled or completed
 * event is checked for space by the database (0186). */
export async function updateEventStatus(
  eventId: string,
  venueId: string,
  status: EventStatus,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const { data, error } = await client.from("events").update({ status }).eq("id", eventId).eq("venue_id", venueId).select("id");
  if (error) rethrowSpaceConflict(error);
  if (!data || data.length === 0) throw new EventNotFoundError();
}

export async function updateEvent(
  eventId: string,
  venueId: string,
  input: UpdateEventInput,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<{ rsvpDeadlineReset: boolean }> {
  const supabase = client;
  try {
    await assertEventNotEnded(eventId, venueId, supabase);
  } catch (err) {
    // Only a save that moves the event out of the past may correct the date.
    const movesForward = !hasEventEnded(input);
    if (!(err instanceof PastEventError && movesForward && (await wrongDateFixable(eventId, venueId, supabase, new Date())))) throw err;
  }
  if (input.room_ids.length > 0) {
    const { data: rooms, error: roomsCheckError } = await supabase
      .from("rooms")
      .select("id")
      .eq("venue_id", venueId)
      .in("id", input.room_ids);
    if (roomsCheckError) throw roomsCheckError;
    if ((rooms ?? []).length !== input.room_ids.length) {
      throw new Error("Една или повеќе сали не припаѓаат на овој локал.");
    }
  }

  if (input.rsvp_deadline && input.rsvp_deadline > input.event_date) throw new Error(RSVP_DEADLINE_AFTER_EVENT_ERROR);

  const added = [...new Set(input.added_menu_ids)];
  const removed = [...new Set(input.removed_menu_ids)];
  await assertMenusAllowed(supabase, venueId, added, eventId);

  // update_event_full (0112; menu diff moved into it by 0124) does the event
  // row, its room diff and its menu-link diff as one Postgres function — one
  // implicit transaction, so a failure partway (e.g. the rooms insert) rolls
  // back the event row change too, instead of leaving an event saved with
  // half-updated rooms (final review finding). Passing only this window's
  // added/removed ids (never a recomputed full list) means a menu linked or
  // unlinked elsewhere in between always survives the save (0124 — the
  // previous read-then-recompute-then-overwrite approach did not).
  // 0236: the edit and its plain columns (Project A §4 self-edit switch, the
  // type label, the answer deadline of 0180) in one transaction, and the
  // deadline reset (0184) done by the database whenever the date moves.
  const { data, error } = await supabase.rpc("update_event_with_details", {
    p_event_id: eventId,
    p_venue_id: venueId,
    p_couple_names: input.couple_names,
    p_event_date: input.event_date,
    p_start_time: input.start_time,
    p_end_time: input.end_time,
    p_event_type: input.event_type,
    p_status: input.status,
    p_guest_count_estimate: input.guest_count_estimate,
    p_room_ids: input.room_ids,
    p_added_menu_ids: added,
    p_removed_menu_ids: removed,
    p_table_ids: input.table_ids ?? null,
    p_seating_self_edit_enabled: input.seating_self_edit_enabled,
    p_event_type_label: normalizeEventTypeLabel(input.event_type, input.event_type_label),
    p_set_rsvp_deadline: input.rsvp_deadline !== undefined,
    p_rsvp_deadline: input.rsvp_deadline ?? null,
  });
  // 0186: no space at the new date/time/hall — the message says what is in the way.
  if (error) rethrowSpaceConflict(error);
  const saved = data as { found: boolean; rsvp_deadline?: string | null; old_rsvp_deadline?: string | null } | null;
  if (!saved?.found) throw new EventNotFoundError();

  // Reset by the database (0236), not changed by this save: the form says so.
  const oldDeadline = saved.old_rsvp_deadline ?? null;
  const changedBySave = input.rsvp_deadline !== undefined && input.rsvp_deadline !== oldDeadline;
  const rsvpDeadlineReset = oldDeadline !== null && (saved.rsvp_deadline ?? null) === null && !changedBySave;
  return { rsvpDeadlineReset };
}

// The routes call these with the service-role client, which bypasses RLS —
// so venueId is required: it is what scopes the write to the caller's venue.
export async function deleteEvent(
  eventId: string,
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
  managerName?: string | null
): Promise<void> {
  const { data, error } = await client.rpc("delete_event_as_manager", {
    p_event_id: eventId,
    p_venue_id: venueId,
    p_manager_name: managerName ?? null,
  });
  if (error) throw error;
  if (!data) throw new EventNotFoundError();
}

/** A21: the couple's email and phone stay required when the venue edits them. */
export async function updateEventContactInfo(
  eventId: string,
  venueId: string,
  input: EventContactInfo,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  // Decision 4: open after the event too (the venue may still need to reach the couple).
  const contacts = parseCoupleContacts(input);
  if (!contacts.ok) throw new Error(contacts.error);
  const { data, error } = await client.from("events").update(contacts.data).eq("id", eventId).eq("venue_id", venueId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new EventNotFoundError();
}

export async function updateEventFinance(
  eventId: string,
  venueId: string,
  input: EventFinanceInfo,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  // Decision 4: the venue's own money stays editable after the event (the
  // final payment usually comes after it) and after a cancellation.
  const { data, error } = await client.from("events").update(input).eq("id", eventId).eq("venue_id", venueId).select("id");
  // 0189: checked on the row too, so a deposit raised without sending the
  // paid amount can't leave it below what's already stored.
  if (error?.code === "23514" && error.message.includes("events_paid_covers_deposit")) throw new Error(PAID_BELOW_DEPOSIT_ERROR);
  if (error) throw error;
  if (!data || data.length === 0) throw new EventNotFoundError();
}
