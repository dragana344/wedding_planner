import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { recordAudit } from "@/lib/audit";
import { numberTables, type RoomLayoutElement } from "@/lib/venue/floorplan";

// DATA-005: export every personal-data table for a venue account or a single
// event (docs/production/DATA-MAP.md). Never exported: credentials and
// session secrets (event_credentials.password_hash, couple_sessions,
// venues.layout_lock_password_hash), the guests' greetings and album photos
// (event_greetings, event_photos: the venue has no access to them, so they
// reach it neither as rows nor as signed links) and the agenda items' photos
// (event_agenda_items.photo_path, 0211: the couple's own, in the private
// event-media bucket; no path and no link in the export), contact_submissions (not
// venue data) and the support tickets between the venue or a couple and the platform
// team — only a couple's tickets that went to the venue (0206) are the
// venue's data and come with their event.
//
// Guests are the couples' data, not the venue's: the venue OWNER's export
// (exportVenueData) carries no guest-identifying data at all (no guest list,
// RSVP answers, per-guest menu picks, seat names, allergy texts); only
// aggregates (menu counts per menu, headcounts) and a note saying so. The same
// goes for the couples' PLANNING content (notes, budget with payments,
// checklist with subtasks, agenda, locations, invitation text and photo,
// co-organizer logins): the venue's staff cannot see it in the venue panel, so
// the owner's export must not be a back door to it. What stays is the venue's
// own business record (events, halls, prices, the deposit and payments the
// venue records, menu totals and sendings, the changes between the two
// sides). The per-event export (exportEventData, a couple's access request)
// still holds all of it.

/**
 * Public tables whose rows reach the export, per subject. The privacy guard
 * test (tests/supabase/privacy_guard.test.ts) checks that every table holding
 * a personal column is listed here or deliberately excluded.
 */
export const EXPORTED_TABLES = [
  "venues",
  "venue_staff",
  "reservations",
  "events",
  "event_credentials",
  "event_co_organizers",
  "event_guests",
  "event_notes",
  "event_agenda_items",
  "event_locations",
  "event_budget_items",
  "event_budget_payments",
  "event_checklist_items",
  "event_checklist_subtasks",
  "event_invitations",
  "event_guest_menu_counts",
  "event_rsvp_answers",
  "event_menu_submissions",
  "event_showcase_photos",
  "event_layout_elements",
  "event_seat_assignments",
  "event_changes",
  "event_change_seen",
  "event_couple_reminders",
  "event_seating_proposals",
  // 0206: only a couple's tickets routed to the venue, and their threads.
  "support_tickets",
  "support_ticket_messages",
] as const;

/**
 * The subset of EXPORTED_TABLES that holds guests' personal data: only the
 * per-event export (exportEventData, a couple's access request) reads them.
 * The venue's export leaves them out (menu counts come as sums per menu,
 * menu submissions without the allergy texts).
 */
export const GUEST_ONLY_EXPORT_TABLES = ["event_guests", "event_rsvp_answers", "event_seat_assignments", "event_guest_menu_counts"] as const;

/**
 * The subset of EXPORTED_TABLES that is the couples' private planning content
 * (not the venue's business record): left out of the venue's export like the
 * guest tables, read only by the per-event export. The money the venue itself
 * records (events.total_price / deposit_paid / amount_paid) is not here.
 */
export const PLANNING_ONLY_EXPORT_TABLES = [
  "event_notes",
  "event_agenda_items",
  "event_locations",
  "event_budget_items",
  "event_budget_payments",
  "event_checklist_items",
  "event_checklist_subtasks",
  "event_invitations",
  "event_co_organizers",
] as const;

const PAGE = 1000;
const ID_CHUNK = 100;

type Row = Record<string, unknown>;

export type EventExport = {
  event: Row;
  couple_login: { username: string; created_at: string } | null;
  /** The couple's organizer logins (0217; retired side rows may remain); never their password hash. */
  co_organizers: Row[];
  guests: Row[];
  notes: Row[];
  agenda: Row[];
  locations: Row[];
  /** Each budget item with its payments (0201). */
  budget: (Row & { payments: Row[] })[];
  checklist: (Row & { subtasks: Row[] })[];
  invitation: (Row & { photo_url: string | null }) | null;
  /** How many of each guest's party picked which menu (0119). */
  guest_menu_counts: Row[];
  /** Menu numbers the couple sent to the venue (0119). */
  menu_submissions: Row[];
  showcase_photos: (Row & { photo_url: string })[];
  seating_labels: Row[];
  seat_assignments: Row[];
  /** Changes to the event's details and who made them (0125); contact values included. */
  change_log: Row[];
  /** How far each side has seen the changes, and who pressed "Видено". */
  change_seen: Row[];
  /** The venue's reminders to send the menu numbers, and who sent them. */
  couple_reminders: Row[];
  /** Seating layouts sent for approval between venue and couple (Project A §5). */
  seating_proposals: Row[];
  /** Every RSVP answer on its own, with what it changed (0179). */
  rsvp_answers: Row[];
  /** The couple's support tickets to the venue (0206: routed to it, or forwarded by it to the admin), each with its thread. */
  support_tickets: (Row & { messages: Row[] })[];
};

/** Why the venue's export holds no guests and no planning content (shown in the file itself). */
export const VENUE_EXPORT_GUEST_NOTE =
  "Личните податоци на гостите (имиња, телефони, е-пошта, одговори на поканата, алергии, коментари и распоред по места) и личната содржина од планирањето на младенците " +
  "(белешки, буџет и плаќања, чеклиста, програма, локации, текст и фотографија на поканата, придружни организатори) ги чуваат младенците, а не локалот. " +
  "Затоа не се дел од податоците на локалот и не се во овој извоз. Тука се само деловните податоци на локалот: настаните, салите, цените, договорената цена и уплатите што ги евидентира локалот, " +
  "како и збирните броеви (број на гости и број на менија).";

export type VenueExport = {
  exported_at: string;
  /** Explains that the guests' personal data and the couples' planning content are held by the couples, not the venue. */
  note_guest_data: string;
  venue: Row;
  staff: { user_id: string; email: string | null; created_at: string | null; last_sign_in_at: string | null }[];
  reservations: Row[];
  /** The halls with their table types and tables: what the ids in the reservations and events stand for. */
  rooms: (Row & { table_types: Row[]; tables: Row[] })[];
  events: EventExport[];
};

export type ExportActor = { actorId?: string | null; requestId?: string | null; managerName?: string | null };

// Explicit column lists for the tables that also hold data we must not hand
// out (secrets) or that is bulky and not personal (layout JSON).
const EVENT_COLUMNS =
  "id, venue_id, couple_names, event_date, start_time, end_time, event_type, status, guest_count_estimate, " +
  "contact_email, contact_email_2, contact_phone, total_price, price_per_guest, contracted_guests, deposit_paid, amount_paid, seating_mode, created_at, personal_data_erased_at";
const VENUE_COLUMNS = "id, name, address, phone, contact_email, website, logo_path, created_at";
// Without the queue flags and the admin's user id (platform staff, not the venue's data).
const TICKET_COLUMNS = "id, event_id, name, problem, description, status, routed_to, forwarded_at, forwarded_by, created_at, resolved_at";
const TICKET_MESSAGE_COLUMNS = "id, ticket_id, author, author_name, body, created_at";

type ExportMode = { guests: boolean; planning: boolean };

const none = () => Promise.resolve([] as Row[]);

/** The per-guest columns of a menu submission (names and allergy texts, and the keyed hash derived from them): never in the venue's export. */
function withoutAllergyData(row: Row): Row {
  const copy = { ...row };
  delete copy.allergy_notes;
  delete copy.allergy_summary;
  delete copy.allergy_key;
  return copy;
}

/** A guest row minus its personal invite token (the link opens that guest's RSVP). */
function withoutInviteToken(guest: Row): Row {
  const copy = { ...guest };
  delete copy.invite_token;
  return copy;
}

/** Every row of `table` whose `column` is in `ids`, paged past PostgREST's row cap. */
async function selectIn(
  client: SupabaseClient,
  table: string,
  columns: string,
  column: string,
  ids: string[],
  orderBy: string[],
): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    for (let from = 0; ; from += PAGE) {
      let query = client.from(table).select(columns).in(column, chunk);
      for (const col of orderBy) query = query.order(col);
      const { data, error } = await query.range(from, from + PAGE - 1);
      if (error) throw error;
      const rows = (data ?? []) as unknown as Row[];
      out.push(...rows);
      if (rows.length < PAGE) break;
    }
  }
  return out;
}

function groupBy(rows: Row[], key: string): Map<string, Row[]> {
  const map = new Map<string, Row[]>();
  for (const row of rows) {
    const k = String(row[key]);
    const list = map.get(k) ?? [];
    list.push(row);
    map.set(k, list);
  }
  return map;
}

/** An agenda item's photo is the couple's alone (private event-media bucket, 0211): the export carries neither its path nor a link. */
function withoutAgendaPhoto(row: Row): Row {
  const copy = { ...row };
  delete copy.photo_path;
  return copy;
}

function publicUrl(client: SupabaseClient, bucket: string, path: unknown): string | null {
  if (typeof path !== "string" || !path) return null;
  return client.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/** Each guest's menu counts, tagged with the guest's event (couple-side export). */
async function guestMenuCounts(client: SupabaseClient, guests: Row[]): Promise<Row[]> {
  const guestEvent = new Map(guests.map((guest) => [String(guest.id), guest.event_id]));
  return (
    await selectIn(
      client,
      "event_guest_menu_counts",
      "guest_id, menu_template_id, count, menu_templates(name)",
      "guest_id",
      Array.from(guestEvent.keys()),
      ["guest_id", "menu_template_id"],
    )
  ).map((row) => ({ event_id: guestEvent.get(String(row.guest_id)), ...row }));
}

/** The venue's view: how many of each menu per event, summed over the guests, with no guest id. */
async function menuCountsPerMenu(client: SupabaseClient, eventIds: string[]): Promise<Row[]> {
  const guests = await selectIn(client, "event_guests", "id, event_id", "event_id", eventIds, ["id"]);
  const guestEvent = new Map(guests.map((guest) => [String(guest.id), String(guest.event_id)]));
  const rows = await selectIn(
    client,
    "event_guest_menu_counts",
    "guest_id, menu_template_id, count, menu_templates(name)",
    "guest_id",
    Array.from(guestEvent.keys()),
    ["guest_id", "menu_template_id"],
  );
  const totals = new Map<string, Row>();
  for (const row of rows) {
    const eventId = guestEvent.get(String(row.guest_id));
    if (!eventId) continue;
    const key = `${eventId}|${String(row.menu_template_id)}`;
    const existing = totals.get(key);
    if (existing) existing.count = Number(existing.count) + Number(row.count);
    else totals.set(key, { event_id: eventId, menu_template_id: row.menu_template_id, count: Number(row.count), menu_templates: row.menu_templates });
  }
  return Array.from(totals.values());
}

async function exportEvents(client: SupabaseClient, events: Row[], mode: ExportMode): Promise<EventExport[]> {
  const ids = events.map((e) => String(e.id));
  if (ids.length === 0) return [];
  const byEvent = "event_id";

  const [credentials, coOrganizers, guests, notes, agenda, locations, budget, checklist, invitations, submissions, showcase, layout, seats, changeLog, changeSeen, reminders, seatingProposals, rsvpAnswers] =
    await Promise.all([
      selectIn(client, "event_credentials", "event_id, username, created_at", byEvent, ids, [byEvent]),
      mode.planning ? selectIn(client, "event_co_organizers", "event_id, access, side, full_name, email, phone, username, created_at", byEvent, ids, [byEvent, "created_at"]) : none(),
      mode.guests
        ? selectIn(client, "event_guests", "*", byEvent, ids, ["created_at", "id"]).then((rows) => rows.map(withoutInviteToken))
        : Promise.resolve([] as Row[]),
      mode.planning ? selectIn(client, "event_notes", "*", byEvent, ids, ["created_at", "id"]) : none(),
      mode.planning ? selectIn(client, "event_agenda_items", "*", byEvent, ids, ["sort_order", "id"]).then((rows) => rows.map(withoutAgendaPhoto)) : none(),
      mode.planning ? selectIn(client, "event_locations", "*", byEvent, ids, ["sort_order", "id"]) : none(),
      mode.planning ? selectIn(client, "event_budget_items", "*", byEvent, ids, ["created_at", "id"]) : none(),
      mode.planning ? selectIn(client, "event_checklist_items", "*", byEvent, ids, ["created_at", "id"]) : none(),
      mode.planning ? selectIn(client, "event_invitations", "*", byEvent, ids, [byEvent]) : none(),
      selectIn(client, "event_menu_submissions", "*", byEvent, ids, ["sent_at", "id"]).then((rows) => (mode.guests ? rows : rows.map(withoutAllergyData))),
      selectIn(client, "event_showcase_photos", "*", byEvent, ids, ["created_at", "id"]),
      selectIn(client, "event_layout_elements", "id, event_id, room_id, element_type, label", byEvent, ids, ["id"]),
      mode.guests
        ? selectIn(client, "event_seat_assignments", "event_id, room_id, layout_element_id, seat_number, guest_id, guest_name", byEvent, ids, ["layout_element_id", "seat_number"])
        : Promise.resolve([] as Row[]),
      selectIn(client, "event_changes", "*", byEvent, ids, ["changed_at", "id"]),
      selectIn(client, "event_change_seen", "*", byEvent, ids, ["viewer", "section"]),
      selectIn(client, "event_couple_reminders", "*", byEvent, ids, ["reminded_at", "id"]),
      selectIn(client, "event_seating_proposals", "*", byEvent, ids, ["created_at", "id"]),
      mode.guests ? selectIn(client, "event_rsvp_answers", "*", byEvent, ids, ["created_at", "id"]) : Promise.resolve([] as Row[]),
    ]);

  // A couple's ticket from before 0206 went to the platform team only and
  // never reached the venue, so it isn't the venue's to export.
  const tickets = (
    await selectIn(client, "support_tickets", `${TICKET_COLUMNS}, submitted_by`, byEvent, ids, ["created_at", "id"])
  )
    .filter((t) => t.submitted_by === "couple" && (t.routed_to === "venue" || t.forwarded_at !== null))
    .map((t) => {
      const copy = { ...t };
      delete copy.submitted_by;
      return copy;
    });
  const ticketMessages = await selectIn(
    client,
    "support_ticket_messages",
    TICKET_MESSAGE_COLUMNS,
    "ticket_id",
    tickets.map((t) => String(t.id)),
    ["created_at", "id"],
  );
  const messagesByTicket = groupBy(ticketMessages, "ticket_id");

  // Counts hang off the guest, not the event. The couple-side export tags each
  // with its guest's event; the venue's gets only the sum per menu (no guest id).
  const menuCounts = mode.guests ? await guestMenuCounts(client, guests) : await menuCountsPerMenu(client, ids);

  // Planning tables (couples' private content) are read only for the couple-side export; `checklist` is empty otherwise.
  const subtasks = await selectIn(
    client,
    "event_checklist_subtasks",
    "*",
    "checklist_item_id",
    checklist.map((c) => String(c.id)),
    ["created_at", "id"],
  );
  const subtasksByItem = groupBy(subtasks, "checklist_item_id");

  const payments = mode.planning ? await selectIn(client, "event_budget_payments", "*", byEvent, ids, ["paid_on", "created_at", "id"]) : [];
  const paymentsByItem = groupBy(payments, "item_id");

  const g = {
    credentials: groupBy(credentials, byEvent),
    coOrganizers: groupBy(coOrganizers, byEvent),
    guests: groupBy(guests, byEvent),
    notes: groupBy(notes, byEvent),
    agenda: groupBy(agenda, byEvent),
    locations: groupBy(locations, byEvent),
    budget: groupBy(budget, byEvent),
    checklist: groupBy(checklist, byEvent),
    invitations: groupBy(invitations, byEvent),
    menuCounts: groupBy(menuCounts, byEvent),
    submissions: groupBy(submissions, byEvent),
    showcase: groupBy(showcase, byEvent),
    labels: groupBy(layout.filter((r) => r.label), byEvent),
    seats: groupBy(seats, byEvent),
    changeLog: groupBy(changeLog, byEvent),
    changeSeen: groupBy(changeSeen, byEvent),
    reminders: groupBy(reminders, byEvent),
    seatingProposals: groupBy(seatingProposals, byEvent),
    rsvpAnswers: groupBy(rsvpAnswers, byEvent),
    tickets: groupBy(tickets, byEvent),
  };

  return events.map((event) => {
    const id = String(event.id);
    const cred = g.credentials.get(id)?.[0];
    const invitation = g.invitations.get(id)?.[0];
    return {
      event,
      couple_login: cred ? { username: String(cred.username), created_at: String(cred.created_at) } : null,
      co_organizers: g.coOrganizers.get(id) ?? [],
      guests: g.guests.get(id) ?? [],
      notes: g.notes.get(id) ?? [],
      agenda: g.agenda.get(id) ?? [],
      locations: g.locations.get(id) ?? [],
      budget: (g.budget.get(id) ?? []).map((item) => ({ ...item, payments: paymentsByItem.get(String(item.id)) ?? [] })),
      checklist: (g.checklist.get(id) ?? []).map((item) => ({ ...item, subtasks: subtasksByItem.get(String(item.id)) ?? [] })),
      invitation: invitation ? { ...invitation, photo_url: publicUrl(client, "invitation-photos", invitation.photo_path) } : null,
      guest_menu_counts: g.menuCounts.get(id) ?? [],
      menu_submissions: g.submissions.get(id) ?? [],
      showcase_photos: (g.showcase.get(id) ?? []).map((p) => ({
        ...p,
        photo_url: publicUrl(client, "event-showcase-photos", p.photo_path) ?? "",
      })),
      seating_labels: g.labels.get(id) ?? [],
      seat_assignments: g.seats.get(id) ?? [],
      change_log: g.changeLog.get(id) ?? [],
      change_seen: g.changeSeen.get(id) ?? [],
      couple_reminders: g.reminders.get(id) ?? [],
      seating_proposals: g.seatingProposals.get(id) ?? [],
      rsvp_answers: g.rsvpAnswers.get(id) ?? [],
      support_tickets: (g.tickets.get(id) ?? []).map((ticket) => ({
        ...ticket,
        messages: messagesByTicket.get(String(ticket.id)) ?? [],
      })),
    };
  });
}

/** Everything personal held for one event (couple, guests, planning tools). Null if the event does not exist. */
export async function exportEventData(eventId: string, actor: ExportActor = {}): Promise<EventExport | null> {
  const client = createServiceRoleClient();
  const { data: event, error } = await client.from("events").select(EVENT_COLUMNS).eq("id", eventId).maybeSingle();
  if (error) throw error;
  if (!event) return null;
  const [result] = await exportEvents(client, [event as unknown as Row], { guests: true, planning: true });
  await recordAudit({
    action: "privacy_export",
    actorType: actor.actorId ? "staff" : "system",
    actorId: actor.actorId,
    venueId: String((event as unknown as Row).venue_id),
    eventId,
    targetId: eventId,
    requestId: actor.requestId,
    managerName: actor.managerName,
    details: { scope: "event" },
  });
  return result;
}

/** Everything held for a venue account: the venue, its staff logins, reservations and every event, without the guests and the couples' planning content (the couples' data). */
export async function exportVenueData(venueId: string, actor: ExportActor = {}): Promise<VenueExport | null> {
  const client = createServiceRoleClient();
  const { data: venue, error } = await client.from("venues").select(VENUE_COLUMNS).eq("id", venueId).maybeSingle();
  if (error) throw error;
  if (!venue) return null;

  const [staffRows, reservations, events, rooms] = await Promise.all([
    selectIn(client, "venue_staff", "user_id", "venue_id", [venueId], ["user_id"]),
    selectIn(client, "reservations", "*, reservation_tables(layout_element_id)", "venue_id", [venueId], ["date", "id"]),
    selectIn(client, "events", `${EVENT_COLUMNS}, event_rooms(room_id)`, "venue_id", [venueId], ["event_date", "id"]),
    selectIn(client, "rooms", "id, name, width_cm, height_cm, created_at, archived_at", "venue_id", [venueId], ["name", "id"]),
  ]);
  const roomIds = rooms.map((r) => String(r.id));
  const [tableTypes, tables] = await Promise.all([
    selectIn(client, "table_types", "id, room_id, name, shape, seats, width_cm, length_cm, quantity", "room_id", roomIds, ["name", "id"]),
    // Archived ones too (0190): old bookings still point at them.
    selectIn(client, "room_layout_elements", "id, room_id, element_type, table_type_id, table_role, label, created_at, archived_at", "room_id", roomIds, ["created_at", "id"]),
  ]);
  const typesByRoom = groupBy(tableTypes, "room_id");
  const tablesByRoom = groupBy(
    tables.filter((t) => t.element_type === "table"),
    "room_id",
  );

  const staff = await Promise.all(
    staffRows.map(async (row) => {
      const userId = String(row.user_id);
      const { data } = await client.auth.admin.getUserById(userId);
      return {
        user_id: userId,
        email: data.user?.email ?? null,
        created_at: data.user?.created_at ?? null,
        last_sign_in_at: data.user?.last_sign_in_at ?? null,
      };
    }),
  );

  const result: VenueExport = {
    exported_at: new Date().toISOString(),
    note_guest_data: VENUE_EXPORT_GUEST_NOTE,
    venue: venue as unknown as Row,
    staff,
    reservations,
    rooms: rooms.map((room) => {
      const own = tablesByRoom.get(String(room.id)) ?? [];
      // "Маса N" as the hall's plan shows it.
      const numbers = numberTables(own.filter((t) => !t.archived_at) as unknown as RoomLayoutElement[]);
      return {
        ...room,
        table_types: typesByRoom.get(String(room.id)) ?? [],
        tables: own.map((t) => ({ ...t, number: numbers.get(String(t.id)) ?? null })),
      };
    }),
    events: await exportEvents(client, events, { guests: false, planning: false }),
  };

  await recordAudit({
    action: "privacy_export",
    actorType: actor.actorId ? "staff" : "system",
    actorId: actor.actorId,
    venueId,
    targetId: venueId,
    requestId: actor.requestId,
    managerName: actor.managerName,
    details: { scope: "venue", events: events.length },
  });
  return result;
}
