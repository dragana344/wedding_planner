import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { TicketAuthor, TicketStatus } from "@/lib/support/tickets";

// Decision 7 (0206): a couple's support ticket goes to their venue first.
// This is the venue's side — "Пораки од парови" on its Поддршка page —
// served only behind manager elevation (/api/venue/support/couples/**), the
// same people who see the couple's contacts. venueId always comes from the
// staff session, never the client.
//
// A venue sees a couple's ticket only when it is, or was, routed to it
// (routed_to 'venue', or forwarded_at set). A couple's ticket from before
// 0206 went to the admin team only and stays out of this list. Every read
// and write is pinned to the venue twice: the ticket's venue_id and its
// event's venue_id.

export type CoupleTicketRouting = "venue" | "forwarded";

export interface VenueCoupleTicket {
  id: string;
  eventId: string;
  coupleNames: string;
  eventDate: string;
  name: string;
  problem: string;
  description: string;
  status: TicketStatus;
  /** "venue": still with the venue; "forwarded": passed on to the admin (the venue still reads and answers it). */
  routing: CoupleTicketRouting;
  forwardedAt: string | null;
  forwardedBy: string | null;
  /** The couple (or the admin) wrote since the venue last opened it. */
  venueUnread: boolean;
  lastMessageAt: string;
  createdAt: string;
}

export interface VenueTicketMessage {
  id: string;
  author: TicketAuthor;
  /** The venue person who answered; null for the couple and the admin. */
  authorName: string | null;
  body: string;
  createdAt: string;
}

type VenueCoupleTicketDb = {
  id: string;
  event_id: string;
  name: string;
  problem: string;
  description: string;
  status: TicketStatus;
  routed_to: "venue" | "admin";
  forwarded_at: string | null;
  forwarded_by: string | null;
  venue_unread: boolean;
  last_message_at: string;
  created_at: string;
  events: { couple_names: string; event_date: string } | { couple_names: string; event_date: string }[] | null;
};
type VenueTicketMessageDb = { id: string; author: TicketAuthor; author_name: string | null; body: string; created_at: string };

const COLUMNS =
  "id, event_id, name, problem, description, status, routed_to, forwarded_at, forwarded_by, venue_unread, last_message_at, created_at, events!inner(couple_names, event_date, venue_id)";
const MESSAGE_COLUMNS = "id, author, author_name, body, created_at";
/** Is, or was, the venue's to handle. */
const VISIBLE_TO_VENUE = "routed_to.eq.venue,forwarded_at.not.is.null";

const db = () => createServiceRoleClient();
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

function toTicket(row: VenueCoupleTicketDb): VenueCoupleTicket {
  const event = one(row.events);
  return {
    id: row.id,
    eventId: row.event_id,
    coupleNames: event?.couple_names ?? "—",
    eventDate: event?.event_date ?? "",
    name: row.name,
    problem: row.problem,
    description: row.description,
    status: row.status,
    routing: row.routed_to === "venue" ? "venue" : "forwarded",
    forwardedAt: row.forwarded_at,
    forwardedBy: row.forwarded_by,
    venueUnread: row.venue_unread,
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
  };
}

const toMessage = (m: VenueTicketMessageDb): VenueTicketMessage => ({
  id: m.id,
  author: m.author,
  authorName: m.author_name,
  body: m.body,
  createdAt: m.created_at,
});

/** This venue's couples' tickets, as a query still to be narrowed (by id) or ordered. */
function venueTickets(venueId: string, columns = COLUMNS) {
  return db()
    .from("support_tickets")
    .select(columns)
    .eq("venue_id", venueId)
    .eq("submitted_by", "couple")
    .eq("events.venue_id", venueId)
    .or(VISIBLE_TO_VENUE);
}

async function findTicket(venueId: string, ticketId: string): Promise<VenueCoupleTicket | null> {
  const { data, error } = await venueTickets(venueId).eq("id", ticketId).maybeSingle();
  if (error) throw error;
  return data ? toTicket(data as unknown as VenueCoupleTicketDb) : null;
}

async function reload(venueId: string, ticketId: string): Promise<VenueCoupleTicket> {
  const ticket = await findTicket(venueId, ticketId);
  if (!ticket) throw new Error("Барањето не е пронајдено.");
  return ticket;
}

export async function listVenueCoupleTickets(venueId: string): Promise<VenueCoupleTicket[]> {
  const { data, error } = await venueTickets(venueId).order("last_message_at", { ascending: false }).limit(500);
  if (error) throw error;
  return ((data ?? []) as unknown as VenueCoupleTicketDb[]).map(toTicket);
}

/** For the Поддршка badge: a count only, so the layout can show it to every staff session. */
export async function countVenueUnreadCoupleTickets(venueId: string): Promise<number> {
  const { count, error } = await db()
    .from("support_tickets")
    .select("id, events!inner(venue_id)", { count: "exact", head: true })
    .eq("venue_id", venueId)
    .eq("submitted_by", "couple")
    .eq("events.venue_id", venueId)
    .eq("venue_unread", true)
    .or(VISIBLE_TO_VENUE);
  if (error) throw error;
  return count ?? 0;
}

/** The ticket and its thread, or null when it isn't this venue's to see. Opening it clears the venue's "new" marker. */
export async function getVenueCoupleThread(venueId: string, ticketId: string): Promise<{ ticket: VenueCoupleTicket; messages: VenueTicketMessage[] } | null> {
  const ticket = await findTicket(venueId, ticketId);
  if (!ticket) return null;
  const { data: messages, error } = await db()
    .from("support_ticket_messages")
    .select(MESSAGE_COLUMNS)
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  if (ticket.venueUnread) {
    const { error: seenError } = await db().from("support_tickets").update({ venue_unread: false }).eq("id", ticketId);
    if (seenError) throw seenError;
    ticket.venueUnread = false;
  }
  return { ticket, messages: ((messages ?? []) as VenueTicketMessageDb[]).map(toMessage) };
}

/** Most characters of a person's name a ticket keeps (0206's checks). */
export const TICKET_PERSON_NAME_MAX = 100;

/**
 * A manager's name as a ticket stores it: whitespace collapsed, trimmed, at
 * most TICKET_PERSON_NAME_MAX characters (a manager name may be up to 200),
 * "Локалот" when nothing is left — so a long name never fails the answer.
 * 0208's triggers do the same in the database.
 */
export function ticketPersonName(name: string): string {
  const fitted = Array.from(name.replace(/\s+/g, " ").trim()).slice(0, TICKET_PERSON_NAME_MAX).join("").trim();
  return fitted || "Локалот";
}

/**
 * The venue answers the couple, signed with the person's name (shown to the
 * venue and the admin; the couple sees "Локалот"). Starts a new ticket; it
 * doesn't touch the admin's queue — a forwarded ticket stays there until the
 * admin answers it. Null when the ticket isn't this venue's.
 */
export async function replyAsVenue(
  venueId: string,
  ticketId: string,
  body: string,
  authorName: string,
): Promise<{ message: VenueTicketMessage; ticket: VenueCoupleTicket } | null> {
  const current = await findTicket(venueId, ticketId);
  if (!current) return null;
  const { data: message, error } = await db()
    .from("support_ticket_messages")
    .insert({ ticket_id: ticketId, author: "venue", author_name: ticketPersonName(authorName), body })
    .select(MESSAGE_COLUMNS)
    .single();
  if (error) throw error;
  const { error: updateError } = await db()
    .from("support_tickets")
    .update({
      ...(current.status === "new" ? { status: "in_progress" } : {}),
      requester_unread: true,
      venue_unread: false,
      last_message_at: (message as VenueTicketMessageDb).created_at,
    })
    .eq("id", ticketId);
  if (updateError) throw updateError;
  return { message: toMessage(message as VenueTicketMessageDb), ticket: await reload(venueId, ticketId) };
}

export type VenueTicketChange = { ok: true; ticket: VenueCoupleTicket } | { ok: false; status: 404 | 409; error: string };

const NOT_FOUND: VenueTicketChange = { ok: false, status: 404, error: "Барањето не е пронајдено." };
const FORWARDED: VenueTicketChange = { ok: false, status: 409, error: "Барањето е препратено до администраторот." };

/** Close ("done") or reopen ("in_progress") a ticket that is still with the venue; once forwarded, the admin decides. */
export async function setVenueCoupleTicketStatus(venueId: string, ticketId: string, status: "in_progress" | "done"): Promise<VenueTicketChange> {
  const current = await findTicket(venueId, ticketId);
  if (!current) return NOT_FOUND;
  if (current.routing !== "venue") return FORWARDED;
  // Closing a closed ticket again keeps its resolved_at, which the 6-month purge counts from.
  if (current.status === status) return { ok: true, ticket: current };
  const { error } = await db()
    .from("support_tickets")
    .update({ status, resolved_at: status === "done" ? new Date().toISOString() : null })
    .eq("id", ticketId)
    .eq("routed_to", "venue");
  if (error) throw error;
  return { ok: true, ticket: await reload(venueId, ticketId) };
}

/**
 * "Препрати до администраторот": the ticket moves to the admin and counts
 * as new there (awaiting_admin). A closed one reopens — the venue is asking
 * for help with it. Forwarding twice is refused (409), so a double click
 * can't overwrite who forwarded it.
 */
export async function forwardCoupleTicket(venueId: string, ticketId: string, forwardedBy: string): Promise<VenueTicketChange> {
  const current = await findTicket(venueId, ticketId);
  if (!current) return NOT_FOUND;
  if (current.routing !== "venue") return FORWARDED;
  const { data, error } = await db()
    .from("support_tickets")
    .update({
      routed_to: "admin",
      forwarded_at: new Date().toISOString(),
      forwarded_by: ticketPersonName(forwardedBy),
      awaiting_admin: true,
      ...(current.status === "done" ? { status: "in_progress", resolved_at: null } : {}),
    })
    .eq("id", ticketId)
    .eq("routed_to", "venue")
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) return FORWARDED;
  return { ok: true, ticket: await reload(venueId, ticketId) };
}
