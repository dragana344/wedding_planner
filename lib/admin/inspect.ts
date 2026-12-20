import "server-only";
import { requireAdmin } from "@/lib/admin/guard";
import { recordAudit } from "@/lib/audit";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { isUuid } from "@/lib/api/schemas";
import { addDaysToIso, todayIn } from "@/lib/date";
import type { EventStatus, EventType } from "@/lib/venue/events";

// "Погледни како локалот": the admin's read-only look at one venue
// (/admin/venues/[id]/inspect). Every read goes through the service role and
// starts with requireAdmin() (same rule as lib/admin/queries.ts). It shows
// what the venue itself works with — events with the couple's names, halls,
// menus, managers' names, settings — but never a guest list, a guest's name,
// an allergy, a couple's contact details or a reservation's contact: those
// tables and columns are never selected here (tests/security/admin-
// static.test.ts). The few totals that come from them (guest numbers,
// reservations per day, storage) arrive already summed from 0207's
// service-role functions. Nothing here writes, except the audit row each
// view leaves (recordInspection).

export const INSPECT_SECTIONS = ["overview", "events", "reservations", "halls", "menus", "managers", "settings"] as const;
export type InspectSection = (typeof INSPECT_SECTIONS)[number];

export const INSPECT_SECTION_LABEL: Record<InspectSection, string> = {
  overview: "Преглед",
  events: "Настани",
  reservations: "Резервации",
  halls: "Сали и маси",
  menus: "Менија",
  managers: "Менаџери",
  settings: "Поставки",
};

/** An unknown or missing ?tab= falls back to the overview. */
export function parseInspectSection(value: string | undefined): InspectSection {
  return (INSPECT_SECTIONS as readonly string[]).includes(value ?? "") ? (value as InspectSection) : "overview";
}

export const INSPECT_EVENTS_PAGE_SIZE = 25;
/** The reservations tab shows this many days from its start date. */
export const INSPECT_RESERVATION_DAYS = 31;

const db = () => createServiceRoleClient();

// Typed by the caller: the client's own inference reads every embedded
// relation as an array, even a to-one embed like rooms(name).
async function check<T>(p: PromiseLike<{ error: unknown; data?: unknown }>): Promise<T> {
  const { error, data } = await p;
  if (error) throw error;
  return data as T;
}

export type InspectVenue = {
  id: string;
  name: string;
  planName: string;
  createdAt: string;
  blockedAt: string | null;
  blockedReason: string | null;
  deletionScheduledFor: string | null;
  /** 0205's restriction level (other than none), when that column exists (read defensively). */
  restriction: { level: string; reason: string | null } | null;
};

/**
 * The restriction level (venues.restriction, 0205). Read on its own and
 * forgiving of a missing column, so this view works before and after that
 * migration: an error means "no level to show", never a broken page.
 */
async function readRestriction(venueId: string): Promise<InspectVenue["restriction"]> {
  try {
    const { data, error } = await db().from("venues").select("restriction, restriction_reason").eq("id", venueId).maybeSingle();
    if (error || !data) return null;
    const row = data as { restriction?: string | null; restriction_reason?: string | null };
    return row.restriction && row.restriction !== "none" ? { level: row.restriction, reason: row.restriction_reason ?? null } : null;
  } catch {
    return null;
  }
}

export async function getInspectVenue(venueId: string): Promise<InspectVenue | null> {
  await requireAdmin();
  if (!isUuid(venueId)) return null;
  const row = await check<{
    id: string;
    name: string;
    created_at: string;
    blocked_at: string | null;
    blocked_reason: string | null;
    deletion_scheduled_for: string | null;
    plans: { name: string } | null;
  } | null>(
    db().from("venues").select("id, name, created_at, blocked_at, blocked_reason, deletion_scheduled_for, plans(name)").eq("id", venueId).maybeSingle()
  );
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    planName: row.plans?.name ?? "-",
    createdAt: row.created_at,
    blockedAt: row.blocked_at,
    blockedReason: row.blocked_reason,
    deletionScheduledFor: row.deletion_scheduled_for,
    restriction: await readRestriction(venueId),
  };
}

/** One audit row per view: who looked at which venue's which tab. No personal data in details. */
export async function recordInspection(venueId: string, section: InspectSection): Promise<void> {
  const ctx = await requireAdmin();
  await recordAudit({ action: "admin_inspected_venue", actorType: "admin", actorId: ctx.adminUserId, venueId, requestId: ctx.requestId, details: { section } });
}

// Overview ------------------------------------------------------------------

export type InspectOverview = {
  events: number;
  upcomingEvents: number;
  cancelledEvents: number;
  halls: number;
  archivedHalls: number;
  tables: number;
  menus: number;
  managers: number;
  /** The newest sign-in of the venue's own login; null = nobody has signed in yet. */
  lastSignInAt: string | null;
  reservationsNext30Days: number;
  storageBytes: number;
};

const countOf = async (p: PromiseLike<{ error: unknown; count: number | null }>): Promise<number> => {
  const { error, count } = await p;
  if (error) throw error;
  return count ?? 0;
};

async function lastVenueSignIn(venueId: string): Promise<string | null> {
  const staff = await check<{ user_id: string }[]>(db().from("venue_staff").select("user_id").eq("venue_id", venueId));
  const times = await Promise.all(
    (staff ?? []).map(async ({ user_id }) => {
      const { data, error } = await db().auth.admin.getUserById(user_id);
      if (error) throw error;
      return data.user?.last_sign_in_at ?? null;
    }),
  );
  return times.filter((t): t is string => t !== null).sort().at(-1) ?? null;
}

export async function getInspectOverview(venueId: string): Promise<InspectOverview> {
  await requireAdmin();
  const today = todayIn();
  const head = { count: "exact" as const, head: true };
  const [events, upcomingEvents, cancelledEvents, rooms, tableTypes, menus, managers, lastSignInAt, reservationDays, storage, ownStorage] = await Promise.all([
    countOf(db().from("events").select("id", head).eq("venue_id", venueId)),
    countOf(db().from("events").select("id", head).eq("venue_id", venueId).gte("event_date", today).neq("status", "cancelled")),
    countOf(db().from("events").select("id", head).eq("venue_id", venueId).eq("status", "cancelled")),
    check<{ id: string; archived_at: string | null }[]>(db().from("rooms").select("id, archived_at").eq("venue_id", venueId)),
    check<{ quantity: number | null; rooms: { venue_id: string } }[]>(
      db().from("table_types").select("quantity, rooms!inner(venue_id)").eq("rooms.venue_id", venueId).is("rooms.archived_at", null)
    ),
    countOf(db().from("menu_templates").select("id", head).eq("venue_id", venueId).is("event_id", null).is("archived_at", null)),
    countOf(db().from("venue_managers").select("id", head).eq("venue_id", venueId)),
    lastVenueSignIn(venueId),
    check<{ reservations: number }[]>(
      db().rpc("admin_venue_reservation_days", { p_venue_id: venueId, p_from: today, p_to: addDaysToIso(today, 29) })
    ),
    check<StorageRow[]>(db().rpc("admin_venue_storage", { p_venue_id: venueId })),
    // 0208: the venue's own files too (logo, showcase and menu photos, pending uploads).
    check<{ bytes: number | string }[]>(db().rpc("admin_venue_storage_extra", { p_venue_id: venueId })),
  ]);
  return {
    events,
    upcomingEvents,
    cancelledEvents,
    halls: rooms.filter((r) => !r.archived_at).length,
    archivedHalls: rooms.filter((r) => r.archived_at).length,
    tables: tableTypes.reduce((sum, t) => sum + (t.quantity ?? 0), 0),
    menus,
    managers,
    lastSignInAt,
    reservationsNext30Days: (reservationDays ?? []).reduce((sum, d) => sum + Number(d.reservations), 0),
    storageBytes: (storage ?? []).reduce((sum, s) => sum + storageTotal(s), 0) + (ownStorage ?? []).reduce((sum, s) => sum + Number(s.bytes), 0),
  };
}

// Events --------------------------------------------------------------------

export type InspectEvent = {
  id: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  status: EventStatus;
  type: EventType;
  typeLabel: string | null;
  coupleNames: string;
  mini: boolean;
  halls: string[];
  guestEstimate: number | null;
  contractedGuests: number | null;
  /** The final number as the venue's reports count it, and where it comes from. */
  finalGuests: number | null;
  finalGuestsSource: "numbers" | "confirmed" | "estimate" | null;
};

type EventDb = {
  id: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  status: EventStatus;
  event_type: EventType;
  event_type_label: string | null;
  couple_names: string;
  seating_mode: string;
  guest_count_estimate: number | null;
  contracted_guests: number | null;
  event_rooms: { rooms: { name: string } | null }[];
};
// Only the columns the venue's own lists show: never the couple's contact
// columns, the seating/layout snapshots or the money fields.
const EVENT_COLUMNS =
  "id, event_date, start_time, end_time, status, event_type, event_type_label, couple_names, seating_mode, guest_count_estimate, contracted_guests, event_rooms(rooms(name))";

/**
 * One page of the venue's events, upcoming first (soonest first), then the
 * past ones (latest first) — the same order the venue reads its own list.
 */
export async function listInspectEvents(venueId: string, page: number): Promise<{ events: InspectEvent[]; total: number; pageCount: number }> {
  await requireAdmin();
  const today = todayIn();
  const size = INSPECT_EVENTS_PAGE_SIZE;
  const [upcoming, past] = await Promise.all([
    countOf(db().from("events").select("id", { count: "exact", head: true }).eq("venue_id", venueId).gte("event_date", today)),
    countOf(db().from("events").select("id", { count: "exact", head: true }).eq("venue_id", venueId).lt("event_date", today)),
  ]);
  const total = upcoming + past;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const from = (Math.min(Math.max(1, page), pageCount) - 1) * size;
  const to = from + size; // exclusive

  const rows: EventDb[] = [];
  if (from < upcoming) {
    rows.push(
      ...(await check<EventDb[]>(
        db()
          .from("events")
          .select(EVENT_COLUMNS)
          .eq("venue_id", venueId)
          .gte("event_date", today)
          .order("event_date", { ascending: true })
          .order("start_time", { ascending: true, nullsFirst: false })
          .order("id")
          .range(from, Math.min(to, upcoming) - 1)
      ))
    );
  }
  if (to > upcoming && past > 0) {
    const pastFrom = Math.max(0, from - upcoming);
    const pastTo = Math.min(to - upcoming, past) - 1;
    if (pastTo >= pastFrom) {
      rows.push(
        ...(await check<EventDb[]>(
          db()
            .from("events")
            .select(EVENT_COLUMNS)
            .eq("venue_id", venueId)
            .lt("event_date", today)
            .order("event_date", { ascending: false })
            .order("start_time", { ascending: false, nullsFirst: false })
            .order("id")
            .range(pastFrom, pastTo)
        ))
      );
    }
  }

  const numbers = rows.length
    ? await check<{ event_id: string; guests: number | null; source: InspectEvent["finalGuestsSource"] }[]>(
        db().rpc("admin_event_guest_numbers", { p_event_ids: rows.map((r) => r.id) })
      )
    : [];
  const byEvent = new Map((numbers ?? []).map((n) => [n.event_id, n]));
  return {
    total,
    pageCount,
    events: rows.map((e) => ({
      id: e.id,
      date: e.event_date,
      startTime: e.start_time,
      endTime: e.end_time,
      status: e.status,
      type: e.event_type,
      typeLabel: e.event_type_label,
      coupleNames: e.couple_names,
      mini: e.seating_mode === "mini",
      halls: e.event_rooms.map((r) => r.rooms?.name).filter((n): n is string => !!n).sort((a, b) => a.localeCompare(b, "mk")),
      guestEstimate: e.guest_count_estimate,
      contractedGuests: e.contracted_guests,
      finalGuests: byEvent.get(e.id)?.guests ?? null,
      finalGuestsSource: byEvent.get(e.id)?.source ?? null,
    })),
  };
}

// Reservations ----------------------------------------------------------------

export type InspectReservationDay = { day: string; reservations: number; people: number; cancelled: number; forEvents: number };

/** Totals per day only — never who booked (0207's admin_venue_reservation_days). */
export async function listInspectReservationDays(venueId: string, from: string): Promise<InspectReservationDay[]> {
  await requireAdmin();
  const rows = await check<{ day: string; reservations: number; people: number; cancelled: number; for_events: number }[]>(
    db().rpc("admin_venue_reservation_days", { p_venue_id: venueId, p_from: from, p_to: addDaysToIso(from, INSPECT_RESERVATION_DAYS - 1) })
  );
  return (rows ?? []).map((r) => ({
    day: r.day,
    reservations: Number(r.reservations),
    people: Number(r.people),
    cancelled: Number(r.cancelled),
    forEvents: Number(r.for_events),
  }));
}

// Halls and tables --------------------------------------------------------------

export type InspectHall = {
  id: string;
  name: string;
  archived: boolean;
  sizeM: string | null;
  tableTypes: { name: string; seats: number; quantity: number }[];
  placedTables: number;
};

export async function listInspectHalls(venueId: string): Promise<InspectHall[]> {
  await requireAdmin();
  const rooms = await check<
    {
      id: string;
      name: string;
      archived_at: string | null;
      width_cm: number | null;
      height_cm: number | null;
      table_types: { name: string; seats: number; quantity: number | null }[];
      room_layout_elements: { id: string; element_type: string; archived_at: string | null }[];
    }[]
  >(
    db()
      .from("rooms")
      .select("id, name, archived_at, width_cm, height_cm, table_types(name, seats, quantity), room_layout_elements(id, element_type, archived_at)")
      .eq("venue_id", venueId)
      .order("name")
  );
  const meters = (cm: number) => String(Math.round(cm / 10) / 10).replace(".", ",");
  return (rooms ?? [])
    .map((r) => ({
      id: r.id,
      name: r.name,
      archived: !!r.archived_at,
      sizeM: r.width_cm && r.height_cm ? `${meters(r.width_cm)} × ${meters(r.height_cm)} m` : null,
      tableTypes: r.table_types
        .map((t) => ({ name: t.name, seats: t.seats, quantity: t.quantity ?? 0 }))
        .sort((a, b) => a.name.localeCompare(b.name, "mk")),
      placedTables: r.room_layout_elements.filter((e) => e.element_type === "table" && !e.archived_at).length,
    }))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, "mk"));
}

// Menus -------------------------------------------------------------------------

export type InspectMenu = { id: string; name: string; archived: boolean; items: number; usedByEvents: number };

/** The venue's own menus (an event's private copy is left out), with how many events picked each. */
export async function listInspectMenus(venueId: string): Promise<{ menus: InspectMenu[]; dishes: number }> {
  await requireAdmin();
  const [menus, dishes] = await Promise.all([
    check<{ id: string; name: string; archived_at: string | null; menu_template_items: { menu_item_id: string }[]; event_menu_templates: { event_id: string }[] }[]>(
      db()
        .from("menu_templates")
        .select("id, name, archived_at, menu_template_items(menu_item_id), event_menu_templates(event_id)")
        .eq("venue_id", venueId)
        .is("event_id", null)
        .order("name")
    ),
    countOf(db().from("menu_items").select("id", { count: "exact", head: true }).eq("venue_id", venueId)),
  ]);
  return {
    dishes,
    menus: (menus ?? [])
      .map((m) => ({
        id: m.id,
        name: m.name,
        archived: !!m.archived_at,
        items: m.menu_template_items.length,
        usedByEvents: new Set(m.event_menu_templates.map((e) => e.event_id)).size,
      }))
      .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, "mk")),
  };
}

// Managers ------------------------------------------------------------------------

export type InspectManager = { id: string; name: string; isOwner: boolean; createdAt: string; locked: boolean };

/** Names and roles only: the password hash is never selected. */
export async function listInspectManagers(venueId: string): Promise<InspectManager[]> {
  await requireAdmin();
  const rows = await check<{ id: string; name: string; is_owner: boolean; created_at: string; locked_until: string | null }[]>(
    db().from("venue_managers").select("id, name, is_owner, created_at, locked_until").eq("venue_id", venueId)
  );
  const now = Date.now();
  return (rows ?? [])
    .map((m) => ({ id: m.id, name: m.name, isOwner: m.is_owner, createdAt: m.created_at, locked: !!m.locked_until && new Date(m.locked_until).getTime() > now }))
    .sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || a.name.localeCompare(b.name, "mk"));
}

// Settings ------------------------------------------------------------------------

export type InspectSettings = {
  address: string | null;
  phone: string | null;
  hasLogo: boolean;
  brandColor: string | null;
  coupleSeatingSelfEdit: boolean;
  rsvpDeadlineDays: number;
  termsVersion: string | null;
  termsAcceptedAt: string | null;
  featureOverrides: number;
};

/** A summary of the venue's Поставки — no secrets (the layout lock's hash is never selected). */
export async function getInspectSettings(venueId: string): Promise<InspectSettings | null> {
  await requireAdmin();
  const [row, overrides] = await Promise.all([
    check<{
      address: string | null;
      phone: string | null;
      logo_path: string | null;
      brand_color: string | null;
      couple_seating_self_edit_enabled: boolean;
      rsvp_deadline_days: number;
      terms_version: string | null;
      terms_accepted_at: string | null;
    } | null>(
      db()
        .from("venues")
        .select("address, phone, logo_path, brand_color, couple_seating_self_edit_enabled, rsvp_deadline_days, terms_version, terms_accepted_at")
        .eq("id", venueId)
        .maybeSingle()
    ),
    countOf(db().from("venue_feature_overrides").select("feature_key", { count: "exact", head: true }).eq("venue_id", venueId)),
  ]);
  if (!row) return null;
  return {
    address: row.address,
    phone: row.phone,
    hasLogo: !!row.logo_path,
    brandColor: row.brand_color,
    coupleSeatingSelfEdit: row.couple_seating_self_edit_enabled,
    rsvpDeadlineDays: row.rsvp_deadline_days,
    termsVersion: row.terms_version,
    termsAcceptedAt: row.terms_accepted_at,
    featureOverrides: overrides,
  };
}

// Storage (also the venue page's storage panel) ------------------------------------

export type StorageRow = {
  event_id: string;
  event_date: string;
  couple_names: string;
  photo_bytes: number;
  photo_count: number;
  video_bytes: number;
  video_count: number;
  greeting_bytes: number;
  greeting_count: number;
  invitation_bytes: number;
  invitation_count: number;
};

export const storageTotal = (s: Pick<StorageRow, "photo_bytes" | "video_bytes" | "greeting_bytes" | "invitation_bytes">): number =>
  Number(s.photo_bytes) + Number(s.video_bytes) + Number(s.greeting_bytes) + Number(s.invitation_bytes);
