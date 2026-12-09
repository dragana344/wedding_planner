import "server-only";
import { requireAdmin } from "@/lib/admin/guard";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { InboxRouting } from "@/lib/admin/queries";
import type { SupportStatus } from "@/lib/support/status";

// One venue's support tickets for its admin page: the venue's own and its
// couples' (also those still with the venue — decision 7, 0206), newest
// activity first, each linking to the admin's ticket thread. Read-only,
// service role (support_tickets has no RLS policies). Same routing rule as
// the inbox (lib/admin/queries.ts): with the venue / forwarded / to admin.

export type VenueTicketRow = {
  id: string;
  subject: string;
  source: "venue" | "couple";
  coupleNames: string | null;
  status: SupportStatus;
  routing: InboxRouting;
  awaitingAdmin: boolean;
  lastActivityAt: string;
};

export const VENUE_TICKETS_LIMIT = 50;

type TicketDb = {
  id: string;
  problem: string;
  submitted_by: "venue" | "couple";
  status: SupportStatus;
  awaiting_admin: boolean;
  routed_to: "venue" | "admin";
  forwarded_at: string | null;
  last_message_at: string;
  events: { couple_names: string } | { couple_names: string }[] | null;
};

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export async function listVenueTickets(venueId: string): Promise<{ rows: VenueTicketRow[]; total: number }> {
  await requireAdmin();
  const { data, error, count } = await createServiceRoleClient()
    .from("support_tickets")
    .select("id, problem, submitted_by, status, awaiting_admin, routed_to, forwarded_at, last_message_at, events(couple_names)", { count: "exact" })
    .eq("venue_id", venueId)
    .order("last_message_at", { ascending: false })
    .limit(VENUE_TICKETS_LIMIT);
  if (error) throw error;
  return {
    total: count ?? 0,
    rows: ((data ?? []) as unknown as TicketDb[]).map((t) => ({
      id: t.id,
      subject: t.problem,
      source: t.submitted_by,
      coupleNames: one(t.events)?.couple_names ?? null,
      status: t.status,
      routing: t.routed_to === "venue" ? "venue" : t.forwarded_at ? "forwarded" : "admin",
      awaitingAdmin: t.awaiting_admin,
      lastActivityAt: t.last_message_at,
    })),
  };
}
