import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { diffSnapshots, type AuditChange, type AuditSnapshot } from "./audit-changes";
import { errorFields, log } from "@/lib/log";

// Decision 6: what an event edit changed, for its audit row. The routes
// read this before and after their write (service-role client, venue
// scoped) and store diffSnapshots(before, after). Contact values and the
// couple's names are read only to see that they changed — diffSnapshots
// never keeps them (PRIVATE_FIELDS).

const COLUMNS =
  "event_date, start_time, end_time, status, event_type, event_type_label, guest_count_estimate, rsvp_deadline, seating_self_edit_enabled, couple_names, contact_email, contact_email_2, contact_phone, total_price, deposit_paid, amount_paid, price_per_guest, contracted_guests, event_rooms(rooms(name)), event_menu_templates(menu_templates(name, event_id))";

type Row = Record<string, unknown> & {
  event_rooms: { rooms: { name: string } | null }[] | null;
  event_menu_templates: { menu_templates: { name: string; event_id: string | null } | null }[] | null;
};

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (typeof v === "string" ? v : null);

/** Which parts of the event a route can change, so each route diffs only its own fields. */
export type EventAuditPart = "details" | "status" | "finance" | "contact";

const PARTS: Record<EventAuditPart, string[]> = {
  details: [
    "couple_names", "event_date", "start_time", "end_time", "status", "event_type", "event_type_label",
    "guest_count_estimate", "rooms", "menus", "rsvp_deadline", "seating_self_edit_enabled",
  ],
  status: ["status"],
  finance: ["total_price", "deposit_paid", "amount_paid", "price_per_guest", "contracted_guests"],
  contact: ["contact"],
};

/** The event's audited fields (only `part`'s), or null when it isn't this venue's. */
export async function eventAuditSnapshot(
  eventId: string,
  venueId: string,
  part: EventAuditPart,
  client: SupabaseClient,
): Promise<AuditSnapshot | null> {
  const { data, error } = await client.from("events").select(COLUMNS).eq("id", eventId).eq("venue_id", venueId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as unknown as Row;
  const all: AuditSnapshot = {
    couple_names: str(row.couple_names),
    event_date: str(row.event_date),
    start_time: str(row.start_time),
    end_time: str(row.end_time),
    status: str(row.status),
    event_type: str(row.event_type),
    event_type_label: str(row.event_type_label),
    guest_count_estimate: num(row.guest_count_estimate),
    rooms: (row.event_rooms ?? []).map((r) => r.rooms?.name ?? "").filter(Boolean),
    // An event's own custom menu may carry the couple's name in its title: never by name.
    menus: (row.event_menu_templates ?? [])
      .map((m) => (m.menu_templates ? (m.menu_templates.event_id ? "сопствено мени" : m.menu_templates.name) : ""))
      .filter(Boolean),
    rsvp_deadline: str(row.rsvp_deadline),
    seating_self_edit_enabled: typeof row.seating_self_edit_enabled === "boolean" ? row.seating_self_edit_enabled : null,
    total_price: num(row.total_price),
    deposit_paid: num(row.deposit_paid),
    amount_paid: num(row.amount_paid),
    price_per_guest: num(row.price_per_guest),
    contracted_guests: num(row.contracted_guests),
    // One marker for the three contact fields; only "changed" is ever stored.
    contact: [row.contact_email, row.contact_email_2, row.contact_phone].map((v) => str(v) ?? "").join("\u0000"),
  };
  return Object.fromEntries(PARTS[part].map((field) => [field, all[field]]));
}

/**
 * Runs `write` between two snapshots and returns what it changed. A failed
 * read afterwards only costs the audit row its changes, never the save.
 */
export async function withEventChanges<T>(
  eventId: string,
  venueId: string,
  part: EventAuditPart,
  client: SupabaseClient,
  write: () => Promise<T>,
): Promise<{ result: T; changes: AuditChange[] }> {
  const before = await eventAuditSnapshot(eventId, venueId, part, client).catch((err) => {
    log("error", "audit_snapshot_failed", { event_id: eventId, ...errorFields(err) });
    return null;
  });
  const result = await write();
  if (!before) return { result, changes: [] };
  const after = await eventAuditSnapshot(eventId, venueId, part, client).catch((err) => {
    log("error", "audit_snapshot_failed", { event_id: eventId, ...errorFields(err) });
    return null;
  });
  return { result, changes: after ? diffSnapshots(before, after) : [] };
}
