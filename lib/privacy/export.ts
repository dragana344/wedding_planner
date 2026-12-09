import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { recordAudit } from "@/lib/audit";

// DATA-005: export every personal-data table for a venue account or a single
// event (docs/production/DATA-MAP.md). Never exported: credentials and
// session secrets (event_credentials.password_hash, couple_sessions,
// venues.layout_lock_password_hash), contact_submissions (not venue data)
// and the support tickets between the venue or a couple and the platform
// team — only a couple's tickets that went to the venue (0206) are the
// venue's data and come with their event.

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
  "event_photos",
  "event_greetings",
  "event_changes",
  "event_change_seen",
  "event_couple_reminders",
  "event_seating_proposals",
  // 0206: only a couple's tickets routed to the venue, and their threads.
  "support_tickets",
  "support_ticket_messages",
] as const;

const PAGE = 1000;
const ID_CHUNK = 100;

type Row = Record<string, unknown>;

export type EventExport = {
  event: Row;
  couple_login: { username: string; created_at: string } | null;
  /** Second logins per side of the family (A12); never their password hash. */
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
  /** Guests' album photos (Session 4); `photo_url` is a signed link valid for 7 days. */
  album_photos: (Row & { photo_url: string | null })[];
  /** Guests' greetings; `video_url` is a signed link valid for 7 days. */
  greetings: (Row & { video_url: string | null })[];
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

export type VenueExport = {
  exported_at: string;
  venue: Row;
  staff: { user_id: string; email: string | null; created_at: string | null; last_sign_in_at: string | null }[];
  reservations: Row[];
  events: EventExport[];
};

export type ExportActor = { actorId?: string | null; requestId?: string | null; managerName?: string | null };

// Explicit column lists for the tables that also hold data we must not hand
// out (secrets) or that is bulky and not personal (layout JSON).
const EVENT_COLUMNS =
  "id, venue_id, couple_names, event_date, start_time, end_time, event_type, status, guest_count_estimate, " +
  "contact_email, contact_email_2, contact_phone, total_price, deposit_paid, amount_paid, created_at, personal_data_erased_at";
const VENUE_COLUMNS = "id, name, address, phone, logo_path, created_at";
// Without uploader_device (0200): a server-side hash of the album page's device
// cookie, of use only for matching that cookie (lib/media/device.ts).
const PHOTO_COLUMNS = "id, event_id, storage_path, bytes, mime, width, height, uploader_name, consent_at, hidden_at, created_at";
// Without the queue flags and the admin's user id (platform staff, not the venue's data).
const TICKET_COLUMNS = "id, event_id, name, problem, description, status, routed_to, forwarded_at, forwarded_by, created_at, resolved_at";
const TICKET_MESSAGE_COLUMNS = "id, ticket_id, author, author_name, body, created_at";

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

const SIGNED_EXPORT_SECONDS = 7 * 24 * 60 * 60;

/** Signed links for private event-media objects, keyed by path. */
async function signedUrls(client: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let i = 0; i < paths.length; i += PAGE) {
    const { data, error } = await client.storage.from("event-media").createSignedUrls(paths.slice(i, i + PAGE), SIGNED_EXPORT_SECONDS);
    if (error) throw error;
    for (const item of data ?? []) if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  }
  return map;
}

function publicUrl(client: SupabaseClient, bucket: string, path: unknown): string | null {
  if (typeof path !== "string" || !path) return null;
  return client.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

async function exportEvents(client: SupabaseClient, events: Row[]): Promise<EventExport[]> {
  const ids = events.map((e) => String(e.id));
  if (ids.length === 0) return [];
  const byEvent = "event_id";

  const [credentials, coOrganizers, guests, notes, agenda, locations, budget, checklist, invitations, submissions, showcase, layout, seats, photos, greetings, changeLog, changeSeen, reminders, seatingProposals, rsvpAnswers] =
    await Promise.all([
      selectIn(client, "event_credentials", "event_id, username, created_at", byEvent, ids, [byEvent]),
      selectIn(client, "event_co_organizers", "event_id, side, username, created_at", byEvent, ids, [byEvent, "side"]),
      selectIn(client, "event_guests", "*", byEvent, ids, ["created_at", "id"]).then((rows) => rows.map(withoutInviteToken)),
      selectIn(client, "event_notes", "*", byEvent, ids, ["created_at", "id"]),
      selectIn(client, "event_agenda_items", "*", byEvent, ids, ["sort_order", "id"]),
      selectIn(client, "event_locations", "*", byEvent, ids, ["sort_order", "id"]),
      selectIn(client, "event_budget_items", "*", byEvent, ids, ["created_at", "id"]),
      selectIn(client, "event_checklist_items", "*", byEvent, ids, ["created_at", "id"]),
      selectIn(client, "event_invitations", "*", byEvent, ids, [byEvent]),
      selectIn(client, "event_menu_submissions", "*", byEvent, ids, ["sent_at", "id"]),
      selectIn(client, "event_showcase_photos", "*", byEvent, ids, ["created_at", "id"]),
      selectIn(client, "event_layout_elements", "id, event_id, room_id, element_type, label", byEvent, ids, ["id"]),
      selectIn(client, "event_seat_assignments", "event_id, room_id, layout_element_id, seat_number, guest_id, guest_name", byEvent, ids, ["layout_element_id", "seat_number"]),
      selectIn(client, "event_photos", PHOTO_COLUMNS, byEvent, ids, ["created_at", "id"]),
      selectIn(client, "event_greetings", "*", byEvent, ids, ["created_at", "id"]),
      selectIn(client, "event_changes", "*", byEvent, ids, ["changed_at", "id"]),
      selectIn(client, "event_change_seen", "*", byEvent, ids, ["viewer", "section"]),
      selectIn(client, "event_couple_reminders", "*", byEvent, ids, ["reminded_at", "id"]),
      selectIn(client, "event_seating_proposals", "*", byEvent, ids, ["created_at", "id"]),
      selectIn(client, "event_rsvp_answers", "*", byEvent, ids, ["created_at", "id"]),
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
  const mediaUrls = await signedUrls(client, [
    ...photos.map((p) => String(p.storage_path)),
    ...greetings.filter((gr) => gr.video_path).map((gr) => String(gr.video_path)),
  ]);

  // Counts hang off the guest, not the event: tag each with its guest's event.
  const guestEvent = new Map(guests.map((guest) => [String(guest.id), guest.event_id]));
  const menuCounts = (
    await selectIn(
      client,
      "event_guest_menu_counts",
      "guest_id, menu_template_id, count, menu_templates(name)",
      "guest_id",
      Array.from(guestEvent.keys()),
      ["guest_id", "menu_template_id"],
    )
  ).map((row) => ({ event_id: guestEvent.get(String(row.guest_id)), ...row }));

  const subtasks = await selectIn(
    client,
    "event_checklist_subtasks",
    "*",
    "checklist_item_id",
    checklist.map((c) => String(c.id)),
    ["created_at", "id"],
  );
  const subtasksByItem = groupBy(subtasks, "checklist_item_id");

  const payments = await selectIn(client, "event_budget_payments", "*", byEvent, ids, ["paid_on", "created_at", "id"]);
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
    photos: groupBy(photos, byEvent),
    greetings: groupBy(greetings, byEvent),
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
      album_photos: (g.photos.get(id) ?? []).map((p) => ({ ...p, photo_url: mediaUrls.get(String(p.storage_path)) ?? null })),
      greetings: (g.greetings.get(id) ?? []).map((gr) => ({
        ...gr,
        video_url: gr.video_path ? (mediaUrls.get(String(gr.video_path)) ?? null) : null,
      })),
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
  const [result] = await exportEvents(client, [event as unknown as Row]);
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

/** Everything personal held for a venue account: the venue, its staff logins, reservations and every event. */
export async function exportVenueData(venueId: string, actor: ExportActor = {}): Promise<VenueExport | null> {
  const client = createServiceRoleClient();
  const { data: venue, error } = await client.from("venues").select(VENUE_COLUMNS).eq("id", venueId).maybeSingle();
  if (error) throw error;
  if (!venue) return null;

  const [staffRows, reservations, events] = await Promise.all([
    selectIn(client, "venue_staff", "user_id", "venue_id", [venueId], ["user_id"]),
    selectIn(client, "reservations", "*, reservation_tables(layout_element_id)", "venue_id", [venueId], ["date", "id"]),
    selectIn(client, "events", EVENT_COLUMNS, "venue_id", [venueId], ["event_date", "id"]),
  ]);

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
    venue: venue as unknown as Row,
    staff,
    reservations,
    events: await exportEvents(client, events),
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
