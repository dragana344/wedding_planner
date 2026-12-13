import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";
import { selectAllPages } from "@/lib/list-bound";
import { guestSeatCapacity } from "@/lib/seating/capacity";
import { eventWindows, type EventCounts } from "@/lib/venue/event-windows";
import { errorFields, log } from "@/lib/log";
import { listUnseenSections } from "@/lib/venue/unseen-changes";
import type { SeenSection } from "@/lib/changes/types";
import { toMenuSubmission, type MenuSubmissionRow } from "@/lib/menu-numbers";
import { DEFAULT_RSVP_DEADLINE_DAYS } from "@/lib/rsvp-deadline";
import { EVENT_PRIVATE_COLUMNS } from "@/lib/venue/event-private";
import type {
  EventBasic,
  EventDetail,
  EventDetailsQuery,
  EventMenu,
  EventMenuItem,
  EventPrivateDetails,
  EventStatus,
  EventType,
} from "@/lib/venue/event-types";


/**
 * Private details for a venue's events (manager/owner routes only): the
 * given ids (the events a screen has open), or every event. Events priced
 * per guest also get `confirmed_people` (0182): the confirmed guests' party
 * sizes, the "final" count while no menu numbers were sent.
 */
export async function listEventPrivateDetails(venueId: string, client: SupabaseClient, ids?: string[]): Promise<EventPrivateDetails[]> {
  const data = await selectAllPages(
    (from, to) => {
      let query = client.from("events").select(`id, ${EVENT_PRIVATE_COLUMNS}`).eq("venue_id", venueId);
      if (ids) query = query.in("id", ids);
      return query.order("id").range(from, to) as unknown as PromiseLike<{ data: EventPrivateDetails[] | null; error: unknown }>;
    },
    "events (private)",
  );
  const rows = data.map((r) => ({
    ...r,
    price_per_guest: r.price_per_guest === null || r.price_per_guest === undefined ? null : Number(r.price_per_guest),
  }));
  const perGuest = rows.filter((r) => r.price_per_guest !== null).map((r) => r.id);
  if (perGuest.length === 0) return rows;
  // A hundred events per request keeps the URL short; every page of guests is read.
  type ConfirmedRow = { id: string; event_id: string; party_size: number; no_meal_count: number | null };
  const guests: ConfirmedRow[] = [];
  for (let i = 0; i < perGuest.length; i += 100) {
    const chunk = perGuest.slice(i, i + 100);
    guests.push(
      ...(await selectAllPages(
        (from, to) =>
          client
            .from("event_guests")
            .select("id, event_id, party_size, no_meal_count")
            .in("event_id", chunk)
            .eq("rsvp_status", "confirmed")
            .order("id")
            .range(from, to) as unknown as PromiseLike<{ data: ConfirmedRow[] | null; error: unknown }>,
        "event_guests (confirmed people)",
      )),
    );
  }
  const people = new Map<string, number>();
  const noMeal = new Map<string, number>();
  for (const g of guests) {
    people.set(g.event_id, (people.get(g.event_id) ?? 0) + g.party_size);
    noMeal.set(g.event_id, (noMeal.get(g.event_id) ?? 0) + (g.no_meal_count ?? 0));
  }
  return rows.map((r) => (r.price_per_guest !== null ? { ...r, confirmed_people: people.get(r.id) ?? 0, confirmed_no_meal: noMeal.get(r.id) ?? 0 } : r));
}

const EVENT_DETAIL_COLUMNS =
  "id, couple_names, event_date, start_time, end_time, status, event_type, event_type_label, guest_count_estimate, seating_self_edit_enabled, seating_mode, rsvp_deadline, created_at, event_rooms(room_id), event_showcase_photos(id), event_layout_elements(element_type, table_role, table_types(seats)), event_menu_templates(menu_templates(id, name, event_id, menu_template_items(menu_items(id, name, course, photo_path)))), event_menu_submissions(id, sent_at, sent_by, counts, menu_titles, total, seen_at, seen_by, source, unanswered, allergy_summary, no_meal_count, estimated_counts, estimated_total)";

type EventDetailRow = {
  id: string;
  created_at: string;
  couple_names: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  status: string;
  event_type: string;
  event_type_label: string | null;
  guest_count_estimate: number | null;
  seating_self_edit_enabled: boolean | null;
  seating_mode: string;
  rsvp_deadline: string | null;
  event_rooms: { room_id: string }[] | null;
  event_showcase_photos: { id: string }[] | null;
  event_layout_elements: unknown;
  event_menu_templates: unknown;
  event_menu_submissions: MenuSubmissionRow[] | null;
  // Present only with includePrivate.
  contact_email?: string | null;
  contact_email_2?: string | null;
  contact_phone?: string | null;
  total_price?: number | null;
  deposit_paid?: number | null;
  amount_paid?: number | null;
};

type MenuTemplateRow = {
  id: string;
  name: string;
  event_id: string | null;
  menu_template_items: { menu_items: EventMenuItem | EventMenuItem[] | null }[] | null;
};

function toEventMenus(raw: unknown): EventMenu[] {
  const links = (raw ?? []) as { menu_templates: MenuTemplateRow | MenuTemplateRow[] | null }[];
  return links
    .map((link) => (Array.isArray(link.menu_templates) ? link.menu_templates[0] : link.menu_templates))
    .filter((t): t is MenuTemplateRow => Boolean(t))
    .map((t) => ({
      id: t.id,
      name: t.name,
      isCustom: t.event_id !== null,
      items: (t.menu_template_items ?? [])
        .map((row) => (Array.isArray(row.menu_items) ? row.menu_items[0] : row.menu_items))
        .filter((item): item is EventMenuItem => Boolean(item)),
    }))
    // The nested select has no order of its own; menus[0] must be stable.
    .sort((a, b) => a.name.localeCompare(b.name, "mk") || a.id.localeCompare(b.id));
}

function toMenuNumbers(rows: MenuSubmissionRow[] | null): EventDetail["menuNumbers"] {
  const [latest, previous] = [...(rows ?? [])]
    .sort((a, b) => b.sent_at.localeCompare(a.sent_at) || b.id.localeCompare(a.id))
    .slice(0, 2)
    .map(toMenuSubmission);
  return { latest: latest ?? null, previous: previous ?? null };
}

function eventDetailsRange(
  client: SupabaseClient,
  venueId: string,
  query: EventDetailsQuery,
  includePrivate: boolean,
  from: number,
  to: number,
) {
  let q = client
    .from("events")
    .select(includePrivate ? `${EVENT_DETAIL_COLUMNS}, ${EVENT_PRIVATE_COLUMNS}` : EVENT_DETAIL_COLUMNS)
    .eq("venue_id", venueId);
  if (query.from) q = q.gte("event_date", query.from);
  if (query.to) q = q.lte("event_date", query.to);
  if (query.before) q = q.lt("event_date", query.before);
  if (query.ids) q = q.in("id", query.ids);
  if (query.activeOnly) q = q.neq("status", "cancelled");
  const ascending = query.order !== "desc";
  return q
    .order("event_date", { ascending })
    .order("start_time", { ascending, nullsFirst: !ascending })
    .order("id", { ascending })
    .order("sent_at", { ascending: false, referencedTable: "event_menu_submissions" })
    .limit(2, { referencedTable: "event_menu_submissions" })
    .range(from, to) as unknown as PromiseLike<{ data: EventDetailRow[] | null; error: unknown }>;
}

/**
 * A venue's events with their rooms, photos and seats — every event the
 * query matches, read page by page so none is lost. Without
 * `includePrivate` (the default — every page a plain staff member can open)
 * the couple's contacts and the money stay null; only a manager-gated route
 * using the service-role client may pass it.
 */
export async function listEventsWithDetails(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient(),
  options: { includePrivate?: boolean } & EventDetailsQuery = {}
): Promise<EventDetail[]> {
  const { includePrivate = false, ...query } = options;
  const rows = await selectAllPages((from, to) => eventDetailsRange(client, venueId, query, includePrivate, from, to), "events (details)");
  return toEventDetails(rows, venueId, client);
}

/** Events on the days from `from` to `to` (inclusive), e.g. the calendar's visible range. */
export function listEventsInRange(venueId: string, from: string, to: string, client: SupabaseClient = resolveSupabaseClient()) {
  return listEventsWithDetails(venueId, client, { from, to });
}

/** One event with its details, or null (not this venue's, or gone). */
export async function getEventDetail(venueId: string, eventId: string, client: SupabaseClient = resolveSupabaseClient()): Promise<EventDetail | null> {
  const [event] = await listEventsWithDetails(venueId, client, { ids: [eventId] });
  return event ?? null;
}

/**
 * One page of a list: `limit` events from `offset` on, and whether more
 * follow (one extra row is read to know).
 */
export async function listEventsPage(
  venueId: string,
  query: EventDetailsQuery & { offset: number; limit: number },
  client: SupabaseClient = resolveSupabaseClient(),
): Promise<{ events: EventDetail[]; hasMore: boolean }> {
  const { offset, limit, ...filters } = query;
  const { data, error } = await eventDetailsRange(client, venueId, filters, false, offset, offset + limit);
  if (error) throw error;
  const rows = data ?? [];
  return { events: await toEventDetails(rows.slice(0, limit), venueId, client), hasMore: rows.length > limit };
}

/** The counts on Настани's tiles and filter chips, and the dashboard's (0185). */
export async function getEventCounts(venueId: string, today: string, client: SupabaseClient = resolveSupabaseClient()): Promise<EventCounts> {
  const { weekEnd, monthEnd } = eventWindows(today);
  const { data, error } = await client.rpc("venue_event_counts", { p_venue_id: venueId, p_today: today, p_week_end: weekEnd, p_month_end: monthEnd });
  if (error) throw error;
  const raw = data as Record<keyof EventCounts, number | string>;
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Number(v)])) as unknown as EventCounts;
}

async function toEventDetails(rows: EventDetailRow[], venueId: string, client: SupabaseClient): Promise<EventDetail[]> {
  if (rows.length === 0) return [];
  // 0180: the venue's answer deadline default, shown as a hint next to each
  // event's own; like the marks below, a failing lookup only loses the hint.
  let rsvpDeadlineDays = DEFAULT_RSVP_DEADLINE_DAYS;
  try {
    const { data: venueRow, error: venueError } = await client.from("venues").select("rsvp_deadline_days").eq("id", venueId).maybeSingle();
    if (venueError) throw venueError;
    rsvpDeadlineDays = (venueRow?.rsvp_deadline_days as number | undefined) ?? DEFAULT_RSVP_DEADLINE_DAYS;
  } catch (err) {
    log("error", "venue rsvp_deadline_days read failed", { venueId, ...errorFields(err) });
  }
  // 0181: guests still to choose a menu, per event — a hint, like the marks below.
  const menuPendingByEvent = new Map<string, number>();
  try {
    const { data: pending, error: pendingError } = await client.rpc("venue_menu_choice_pending", { p_venue_id: venueId });
    if (pendingError) throw pendingError;
    for (const row of (pending ?? []) as { event_id: string; guests: number }[]) menuPendingByEvent.set(row.event_id, row.guests);
  } catch (err) {
    log("error", "venue_menu_choice_pending failed", { venueId, ...errorFields(err) });
  }
  // The "!" marks are decorative: a failing lookup must not take the list down.
  const unseenByEvent = await listUnseenSections(venueId, client).catch((err) => {
    log("error", "venue_unseen_change_sections failed", { venueId, ...errorFields(err) });
    return new Map<string, SeenSection[]>();
  });

  return rows.map((event) => {
    const layoutElements = (event.event_layout_elements ?? []) as unknown as {
      element_type: string;
      table_role: string | null;
      table_types: { seats: number } | { seats: number }[] | null;
    }[];
    const seatedCount = guestSeatCapacity(
      layoutElements.map((el) => ({ ...el, seats: (Array.isArray(el.table_types) ? el.table_types[0] : el.table_types)?.seats })),
    );

    return {
      id: event.id,
      couple_names: event.couple_names,
      event_date: event.event_date,
      start_time: event.start_time,
      end_time: event.end_time,
      status: event.status as EventStatus,
      event_type: event.event_type as EventType,
      event_type_label: event.event_type_label,
      guest_count_estimate: event.guest_count_estimate,
      seating_self_edit_enabled: event.seating_self_edit_enabled,
      seating_mode: event.seating_mode as "full" | "mini",
      rsvp_deadline: event.rsvp_deadline,
      rsvp_deadline_days: rsvpDeadlineDays,
      created_at: event.created_at,
      menus: toEventMenus(event.event_menu_templates),
      room_ids: ((event.event_rooms ?? []) as { room_id: string }[]).map((r) => r.room_id),
      hasShowcasePhotos: ((event.event_showcase_photos ?? []) as { id: string }[]).length > 0,
      seatedCount,
      contact_email: event.contact_email ?? null,
      contact_email_2: event.contact_email_2 ?? null,
      contact_phone: event.contact_phone ?? null,
      total_price: event.total_price ?? null,
      deposit_paid: event.deposit_paid ?? null,
      amount_paid: event.amount_paid ?? null,
      unseenSections: unseenByEvent.get(event.id) ?? [],
      menuNumbers: toMenuNumbers(event.event_menu_submissions),
      menuChoicePending: menuPendingByEvent.get(event.id) ?? 0,
    };
  });
}

export async function getEventById(
  eventId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<EventBasic | null> {
  const { data, error } = await client
    .from("events")
    .select("id, venue_id, couple_names, event_date, start_time, end_time, guest_count_estimate, seating_mode")
    .eq("id", eventId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Confirms the caller is venue staff for the venue that owns `eventId`.
 *
 * The caller's identity is established via the request-scoped `supabase` client's
 * `auth.getUser()` (session/cookie-bound, so it cannot be spoofed). Per Task 5's RLS
 * policies, `venue_staff` grants no access at all to anon/authenticated roles
 * (staff-to-venue assignment is only ever manageable via service_role), so the
 * `venue_staff` lookup must go through `adminClient` — but it is always filtered by
 * the caller's own verified user id, so this can never read another user's staff
 * row. `events` is likewise looked up via `adminClient` since the caller isn't
 * necessarily authorized to read the event yet.
 */
export async function isVenueStaffForEvent(
  supabase: SupabaseClient,
  adminClient: SupabaseClient,
  eventId: string
): Promise<boolean> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;

  const { data: staff } = await adminClient
    .from("venue_staff")
    .select("venue_id")
    .eq("user_id", user.id)
    .single();
  if (!staff) return false;

  const { data: event } = await adminClient
    .from("events")
    .select("venue_id")
    .eq("id", eventId)
    .single();
  if (!event) return false;

  return event.venue_id === staff.venue_id;
}

/**
 * Dates within [fromDate, toDate] where each of `roomIds` already has a
 * `full`-mode event (room already fully claimed that day), grouped by
 * room_id — for the event-wizard's date step to ring each date per the
 * room(s) it's already booked for: a heads-up on the calendar only (the
 * time-aware space rule itself is venue_space_check / 0186).
 */
export async function listFullyBookedDatesByRoom(
  roomIds: string[],
  fromDate: string,
  toDate: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<Record<string, string[]>> {
  if (roomIds.length === 0) return {};
  const { data, error } = await client
    .from("event_rooms")
    .select("room_id, events!inner(event_date, seating_mode, status)")
    .in("room_id", roomIds)
    .eq("events.seating_mode", "full")
    .neq("events.status", "cancelled")
    .gte("events.event_date", fromDate)
    .lte("events.event_date", toDate);
  if (error) throw error;
  const byRoom: Record<string, Set<string>> = {};
  for (const row of data ?? []) {
    const date = (row.events as unknown as { event_date: string }).event_date;
    (byRoom[row.room_id as string] ??= new Set()).add(date);
  }
  return Object.fromEntries(Object.entries(byRoom).map(([roomId, dates]) => [roomId, Array.from(dates).sort()]));
}

/**
 * How many (non-cancelled) events the venue already has on each date within
 * [fromDate, toDate], any room or seating mode — for the event-wizard's date
 * calendar to show a dot per event, so a day that already holds two events
 * reads differently from a day with one.
 */
export async function countEventsByDate(
  venueId: string,
  fromDate: string,
  toDate: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<Record<string, number>> {
  const { data, error } = await client
    .from("events")
    .select("event_date")
    .eq("venue_id", venueId)
    .neq("status", "cancelled")
    .gte("event_date", fromDate)
    .lte("event_date", toDate);
  if (error) throw error;
  const counts: Record<string, number> = {};
  for (const row of data ?? []) {
    const date = row.event_date as string;
    counts[date] = (counts[date] ?? 0) + 1;
  }
  return counts;
}
