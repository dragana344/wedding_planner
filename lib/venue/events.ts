import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";
import { MAX_LIST_ROWS } from "@/lib/list-bound";
import { parseCoupleContacts, type CoupleContactsInput } from "@/lib/venue/event-contacts";
import { credentialsError } from "@/lib/venue/credentials";
import { hasEventEnded, type EventTimes } from "@/lib/venue/event-end";
import { eventWindows, type EventCounts } from "@/lib/venue/event-windows";
import { errorFields, log } from "@/lib/log";
import { listUnseenSections } from "@/lib/venue/unseen-changes";
import type { SeenSection } from "@/lib/changes/types";
import { toMenuSubmission, type MenuSubmission, type MenuSubmissionRow } from "@/lib/menu-numbers";
import type { SnapshotElement } from "@/lib/venue/room-presets";
import { normalizeEventTypeLabel } from "@/lib/venue/event-display";
import { rethrowSpaceConflict, spaceConflictError } from "@/lib/venue/space";
import { DEFAULT_RSVP_DEADLINE_DAYS, RSVP_DEADLINE_AFTER_EVENT_ERROR, rsvpDeadlineResets } from "@/lib/rsvp-deadline";

/** Lifecycle of an event as tracked by venue staff. Mirrors the DB check constraint. */
export type EventStatus =
  | "preparation"
  | "confirmed"
  | "in_progress"
  | "completed"
  | "cancelled";

/** Drives icon and colour coding across the calendar and event lists. */
export type EventType =
  | "wedding"
  | "birthday"
  | "baptism"
  | "graduation"
  | "corporate"
  | "anniversary"
  | "family"
  | "conference"
  | "presentation"
  | "seminar"
  | "team_building"
  | "new_year"
  | "school"
  | "baby_shower"
  | "other";

export interface EventMenuItem {
  id: string;
  name: string;
  course: string;
  photo_path: string | null;
}

export interface EventMenu {
  id: string;
  name: string;
  /** An event-only menu built by the manager (menu_templates.event_id set). */
  isCustom: boolean;
  items: EventMenuItem[];
}

export interface EventDetail {
  id: string;
  couple_names: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  status: EventStatus;
  event_type: EventType;
  /** An "Друго" event's own type name (0148), e.g. "Прослава за 20 години брак". */
  event_type_label?: string | null;
  guest_count_estimate: number | null;
  /** When the event was created: the menu-numbers timeline is counted from it. */
  created_at: string;
  /** Every menu linked to the event (event_menu_templates), custom ones included. */
  menus: EventMenu[];
  room_ids: string[];
  hasShowcasePhotos: boolean;
  seatedCount: number;
  contact_email: string | null;
  contact_email_2: string | null;
  contact_phone: string | null;
  total_price: number | null;
  deposit_paid: number | null;
  /** 0187: "Платено вкупно", the deposit included; null = only the deposit so far. Private, like total_price. */
  amount_paid?: number | null;
  /** 0182: the per-guest price and guest count the total was agreed on (price calculator); null when typed by hand. Private, like total_price. */
  price_per_guest?: number | null;
  contracted_guests?: number | null;
  /** 0182: confirmed people (private route only), for "Конечно" while no numbers were sent. */
  confirmed_people?: number | null;
  /** Of `confirmed_people`: children eating no meal, not priced (private route only). */
  confirmed_no_meal?: number | null;
  /** Sections the couple changed (or numbers they sent) that the venue hasn't seen yet. */
  unseenSections: SeenSection[];
  /** What the couple sent the venue: the newest sending and the one before it. */
  menuNumbers: { latest: MenuSubmission | null; previous: MenuSubmission | null };
  /** Project A §4: null follows venues.couple_seating_self_edit_enabled; true/false overrides it for this event. */
  seating_self_edit_enabled: boolean | null;
  /** Project B §1: 'mini' claims part of a room's capacity (a linked reservations row), 'full' claims the whole room. */
  seating_mode: "full" | "mini";
  /** 0180: this event's own guest answer deadline; null follows the venue's "N days before". */
  rsvp_deadline?: string | null;
  /** 0180: the venue's "N days before the event" default. */
  rsvp_deadline_days?: number;
  /** 0181: confirmed guests who still have to choose their menus (2+ menus only). */
  menuChoicePending?: number;
}

/**
 * The couple's contact details and the event's money — manager/owner only
 * (migration 0117 withholds these columns from plain staff sessions). Read
 * only server-side with the service-role client, behind an elevation check.
 */
export const EVENT_PRIVATE_COLUMNS = "contact_email, contact_email_2, contact_phone, total_price, deposit_paid, amount_paid, price_per_guest, contracted_guests";

export type EventPrivateDetails = Pick<
  EventDetail,
  | "id"
  | "contact_email"
  | "contact_email_2"
  | "contact_phone"
  | "total_price"
  | "deposit_paid"
  | "amount_paid"
  | "price_per_guest"
  | "contracted_guests"
  | "confirmed_people"
  | "confirmed_no_meal"
>;

/**
 * Every page of a query, MAX_LIST_ROWS at a time (the API's own cap), so a
 * long list is never cut silently. `page(from, to)` runs the query for one
 * inclusive row range; it must be ordered for the pages to line up. A hard
 * ceiling stays as a guard, logged when reached.
 */
const MAX_PAGES = 20;
async function selectAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  list: string,
): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await page(i * MAX_LIST_ROWS, (i + 1) * MAX_LIST_ROWS - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < MAX_LIST_ROWS) return rows;
  }
  log("warn", "list_bound_reached", { list, max: MAX_PAGES * MAX_LIST_ROWS });
  return rows;
}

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

/** Clears the private fields — what a plain staff session is given. */
export function withoutPrivateDetails<T extends EventDetail>(event: T): T {
  return {
    ...event,
    contact_email: null,
    contact_email_2: null,
    contact_phone: null,
    total_price: null,
    deposit_paid: null,
    amount_paid: null,
    price_per_guest: null,
    contracted_guests: null,
    confirmed_people: null,
    confirmed_no_meal: null,
  };
}

const EVENT_DETAIL_COLUMNS =
  "id, couple_names, event_date, start_time, end_time, status, event_type, event_type_label, guest_count_estimate, seating_self_edit_enabled, seating_mode, rsvp_deadline, created_at, event_rooms(room_id), event_showcase_photos(id), event_layout_elements(element_type, table_types(seats)), event_menu_templates(menu_templates(id, name, event_id, menu_template_items(menu_items(id, name, course, photo_path)))), event_menu_submissions(id, sent_at, sent_by, counts, menu_titles, total, seen_at, seen_by, source, unanswered, allergy_summary, no_meal_count, estimated_counts, estimated_total)";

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

/** Which of a venue's events a details query reads (every filter optional). */
export interface EventDetailsQuery {
  /** event_date on or after / on or before / strictly before (ISO dates). */
  from?: string;
  to?: string;
  before?: string;
  ids?: string[];
  /** Leave out cancelled events. */
  activeOnly?: boolean;
  /** By date (then start time, then id, so pages line up); "desc" is newest first. */
  order?: "asc" | "desc";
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
      table_types: { seats: number } | { seats: number }[] | null;
    }[];
    const seatedCount = layoutElements
      .filter((el) => el.element_type === "table")
      .reduce((sum, el) => {
        const tableType = Array.isArray(el.table_types) ? el.table_types[0] : el.table_types;
        return sum + (tableType?.seats ?? 0);
      }, 0);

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

export interface EventBasic {
  id: string;
  venue_id: string;
  couple_names: string;
  event_date: string;
  /** For "has it ended" (decision 4). */
  start_time: string | null;
  end_time: string | null;
  guest_count_estimate: number | null;
  seating_mode: "full" | "mini";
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

/** The venue's own shared packages, plus the event's own custom menus — never
 * another venue's menu or another event's custom one. */
async function assertMenusAllowed(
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

export interface CreateEventInput {
  venue_id: string;
  couple_names: string;
  event_date: string;
  /** Optional at creation — staff often book a date before pinning the hours. */
  start_time?: string | null;
  end_time?: string | null;
  event_type?: EventType;
  /** An "Друго" event's own type name (0148); dropped for any other type. */
  event_type_label?: string | null;
  status?: EventStatus;
  guest_count_estimate?: number | null;
  room_ids: string[];
  /** The menus linked to the event, in order; may be empty. */
  menu_template_ids: string[];
  /** A21: required, saved with the event. */
  contacts: CoupleContactsInput;
  /** Optional, set in the same insert as the rest of the event — folded in
   * here (rather than a follow-up updateEventFinance call) specifically so
   * creating a deliberately backdated event with its finance figures
   * already known doesn't trip the past-event write lock that call now has
   * (security review finding: past events are read-only, enforced
   * server-side — see assertEventNotEnded/PastEventError below). An insert
   * has no "past" state to violate; only *editing* an existing event does. */
  total_price?: number | null;
  deposit_paid?: number | null;
  /** 0182: set when the total came from the per-guest calculator (written right after the insert). */
  price_per_guest?: number | null;
  contracted_guests?: number | null;
  /** Security review fix: the couple's login is created here, server-side,
   * in the same call as the event row — create_event_credentials' direct
   * `authenticated` grant was revoked (0111) since it let any staff session
   * mint a couple login with a password of their own choosing. */
  credentials?: { username: string; password: string };
  /** 0217: the event's organizers (1 or 2; for a wedding the bride and the
   * groom), each with their own login. The wizard always sends these. When
   * given they are validated here and `credentials` is ignored: the event is
   * created with a throwaway shared login. The organizers themselves are made
   * (and the throwaway login retired) by finishEventOrganizers in
   * lib/venue/event-organizers-server.ts, which the API route calls right
   * after this: that part needs the server-only service-role client, so it
   * cannot live in this module (client components import it). */
  organizers?: NewEventOrganizer[];
  /** Which elevated manager created this event, for the couple-credentials audit row (0133). */
  managerName?: string | null;
  /** Project A §1: 'full' claims the whole room; 'mini' (Project B) shares capacity. Defaults to 'full' (see migration 0136's note on the column default). */
  seating_mode?: "full" | "mini";
  /** The manager's chosen starting layout per room (a saved preset's
   * snapshot, or one built from scratch), keyed by room_id — resolved in
   * the wizard before submit. Omitted keeps create_event_full's old
   * behaviour of auto-copying the room's live template (0141). */
  room_layouts?: Record<string, SnapshotElement[]>;
}

export interface NewEventOrganizer {
  full_name: string;
  email: string;
  phone?: string;
  /** Weddings: "bride" or "groom" label; one each. */
  party?: "bride" | "groom" | "" | null;
  username: string;
  password: string;
}

const ORGANIZERS_REQUIRED_ERROR = "Додадете организатор.";
const SHARED_LOGIN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_";

/** A 24-character random password for the throwaway shared login; never returned, never logged. */
function throwawaySharedPassword(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => SHARED_LOGIN_ALPHABET[b % SHARED_LOGIN_ALPHABET.length]).join("");
}

/** Validates the organizers before anything is written (the plain Error is shown to the user). */
export async function validateNewEventOrganizers(organizers: NewEventOrganizer[]): Promise<NewEventOrganizer[]> {
  if (organizers.length < 1) throw new Error(ORGANIZERS_REQUIRED_ERROR);
  if (organizers.length > 2) throw new Error("Најмногу двајца организатори по настан.");
  // Dynamic: schemas.ts imports this module, so a static import would be a cycle.
  const { organizerCreateBody } = await import("@/lib/api/schemas");
  const parsed: NewEventOrganizer[] = [];
  for (const organizer of organizers) {
    const result = organizerCreateBody.safeParse(organizer);
    if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Организаторите не можеа да се зачуваат. Обидете се повторно.");
    parsed.push({ ...result.data, party: result.data.party || null });
  }
  if (parsed.length === 2) {
    if (parsed[0].username.toLowerCase() === parsed[1].username.toLowerCase()) throw new Error("Двајцата организатори мора да имаат различно корисничко име.");
    if (parsed[0].party && parsed[0].party === parsed[1].party) throw new Error("Оваа улога е веќе зафатена.");
  }
  return parsed;
}

export async function createEvent(input: CreateEventInput, client: SupabaseClient = resolveSupabaseClient()): Promise<{ id: string }> {
  const contacts = parseCoupleContacts(input.contacts);
  if (!contacts.ok) throw new Error(contacts.error);
  const supabase = client;
  const organizers = input.organizers ? await validateNewEventOrganizers(input.organizers) : null;
  if (!organizers && !input.credentials) throw new Error(ORGANIZERS_REQUIRED_ERROR);

  if (input.room_ids.length > 0) {
    const { data: rooms, error: roomsCheckError } = await supabase
      .from("rooms")
      .select("id")
      .eq("venue_id", input.venue_id)
      .in("id", input.room_ids);
    if (roomsCheckError) throw roomsCheckError;
    if ((rooms ?? []).length !== input.room_ids.length) {
      throw new Error("Една или повеќе сали не припаѓаат на овој локал.");
    }
  }

  await assertMenusAllowed(supabase, input.venue_id, input.menu_template_ids, null);

  // create_event_full (0112) does the event row, its rooms and the couple's
  // login as one Postgres function — one implicit transaction, so a failure
  // partway (e.g. the credentials insert) rolls back everything else the
  // function did instead of needing JS-level compensating cleanup that
  // could itself fail independently (final review finding).
  const { data: eventId, error } = await supabase.rpc("create_event_full", {
    p_venue_id: input.venue_id,
    p_couple_names: input.couple_names,
    p_event_date: input.event_date,
    p_start_time: input.start_time ?? null,
    p_end_time: input.end_time ?? null,
    p_event_type: input.event_type ?? "other",
    p_status: input.status ?? "preparation",
    p_guest_count_estimate: input.guest_count_estimate ?? null,
    p_room_ids: input.room_ids,
    p_contact_email: contacts.data.contact_email,
    p_contact_email_2: contacts.data.contact_email_2,
    p_contact_phone: contacts.data.contact_phone,
    p_total_price: input.total_price ?? null,
    p_deposit_paid: input.deposit_paid ?? null,
    p_username: organizers ? `shared-${crypto.randomUUID()}` : input.credentials!.username,
    p_password: organizers ? throwawaySharedPassword() : input.credentials!.password,
    p_menu_template_ids: input.menu_template_ids,
    p_manager_name: input.managerName ?? null,
    p_seating_mode: input.seating_mode ?? "full",
    p_room_layouts: input.room_layouts ?? null,
  });
  // The couple's login is created inside create_event_full (0112): a taken
  // username must still say so, not "the event could not be saved". No
  // space in the hall (0186) says what is in the way.
  if (error) throw spaceConflictError(error) ?? credentialsError(error);

  // 0148: a plain column, so a follow-up update rather than another
  // create_event_full parameter (same as updateEvent's self-edit switch).
  // The event already exists by now: a failed label write is logged, not
  // thrown, so the manager isn't told to retry and create a duplicate.
  const typeLabel = normalizeEventTypeLabel(input.event_type, input.event_type_label);
  if (typeLabel) {
    const { error: labelError } = await supabase.from("events").update({ event_type_label: typeLabel }).eq("id", eventId as string);
    if (labelError) log("error", "event_type_label update failed", { eventId, ...errorFields(labelError) });
  }
  // 0182: the per-guest price, same follow-up pattern (logged, not thrown).
  if (input.price_per_guest !== undefined && input.price_per_guest !== null) {
    const { error: priceError } = await supabase
      .from("events")
      .update({ price_per_guest: input.price_per_guest, contracted_guests: input.contracted_guests ?? null })
      .eq("id", eventId as string);
    if (priceError) log("error", "price_per_guest update failed", { eventId, ...errorFields(priceError) });
  }
  return { id: eventId as string };
}

export interface UpdateEventInput {
  couple_names: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  status: EventStatus;
  event_type: EventType;
  /** An "Друго" event's own type name (0148); cleared for any other type. */
  event_type_label?: string | null;
  guest_count_estimate: number | null;
  room_ids: string[];
  /** The menus the editing window linked / unlinked, relative to what it saw —
   * never the full list, so a menu added elsewhere meanwhile survives the save. */
  added_menu_ids: string[];
  removed_menu_ids: string[];
  /** Project A §4: null follows the venue-wide switch; true/false overrides it. */
  seating_self_edit_enabled: boolean | null;
  /** 0180: this event's own guest answer deadline (null: the venue's default); left out, it is kept. */
  rsvp_deadline?: string | null;
  /** 0186: a mini event's tables — required when it moves to another hall
   * and already had tables there; left out keeps them. */
  table_ids?: string[] | null;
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
  await assertEventNotEnded(eventId, venueId, supabase);
  const { data: stored, error: storedError } = await supabase
    .from("events")
    .select("event_date, rsvp_deadline, venues(rsvp_deadline_days)")
    .eq("id", eventId)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (storedError) throw storedError;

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
  const { data: found, error } = await supabase.rpc("update_event_full", {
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
  });
  // 0186: no space at the new date/time/hall — the message says what is in the way.
  if (error) rethrowSpaceConflict(error);
  if (!found) throw new EventNotFoundError();

  // 0184: moved later with its own deadline left as it was, and that
  // deadline now falls before the new date's default: back to the default.
  const venueDays = (stored?.venues as unknown as { rsvp_deadline_days: number } | null)?.rsvp_deadline_days ?? DEFAULT_RSVP_DEADLINE_DAYS;
  const rsvpDeadlineReset = stored
    ? rsvpDeadlineResets({
        oldDate: stored.event_date as string,
        newDate: input.event_date,
        oldDeadline: (stored.rsvp_deadline as string | null) ?? null,
        newDeadline: input.rsvp_deadline,
        defaultDays: venueDays,
      })
    : false;
  const deadline = rsvpDeadlineReset ? null : input.rsvp_deadline;

  // Project A §4: a plain column, no room/menu diffing involved — a direct
  // follow-up update rather than another update_event_full parameter. The
  // answer deadline (0180) is the same kind of plain column.
  const { error: selfEditError } = await supabase
    .from("events")
    .update({
      seating_self_edit_enabled: input.seating_self_edit_enabled,
      event_type_label: normalizeEventTypeLabel(input.event_type, input.event_type_label),
      ...(deadline !== undefined ? { rsvp_deadline: deadline } : {}),
    })
    .eq("id", eventId)
    .eq("venue_id", venueId);
  if (selfEditError) throw selfEditError;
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

export interface EventContactInfo {
  contact_email: string | null;
  contact_email_2: string | null;
  contact_phone: string | null;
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

export interface EventFinanceInfo {
  total_price: number | null;
  deposit_paid: number | null;
  /** 0182: left out = unchanged; null = the total was typed by hand (no per-guest comparison). */
  price_per_guest?: number | null;
  contracted_guests?: number | null;
  /** 0187: "Платено вкупно", the deposit included; null = only the deposit so far. Left out = unchanged. */
  amount_paid?: number | null;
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

export const DEPOSIT_OVER_TOTAL_ERROR = "Капарот не може да биде поголем од вкупната цена.";

/** The form's check before saving finance: a deposit above the agreed price is a typing mistake. */
export function depositExceedsTotal(totalPrice: string, depositPaid: string): boolean {
  return totalPrice !== "" && depositPaid !== "" && Number(depositPaid) > Number(totalPrice);
}

export const PAID_BELOW_DEPOSIT_ERROR = "Платеното вкупно не може да биде помало од капарот.";

/** 0187: "Платено вкупно" includes the deposit, so it can't be less than it. */
export function paidBelowDeposit(amountPaid: string, depositPaid: string): boolean {
  return amountPaid !== "" && depositPaid !== "" && Number(amountPaid) < Number(depositPaid);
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
