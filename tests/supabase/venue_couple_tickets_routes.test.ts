import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Decision 7 (0206): /api/venue/support/couples/** — a venue's couples'
// support tickets. Manager only (re-verified on every call), and a venue
// only ever reaches the tickets of its own events.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const PASSWORD = "staff-password-123";
const EMAIL_A = `couple-tickets-a-${stamp}@test.local`;
const EMAIL_B = `couple-tickets-b-${stamp}@test.local`;

const session = vi.hoisted(() => ({ email: null as string | null }));
vi.mock("@/lib/supabase/server", async () => {
  const { createClient: create } = await import("@supabase/supabase-js");
  return {
    createServerSupabaseClient: async () => {
      const c = create(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      if (session.email) await c.auth.signInWithPassword({ email: session.email, password: "staff-password-123" });
      return c;
    },
  };
});

import { GET as listRoute } from "@/app/api/venue/support/couples/route";
import { GET as threadRoute, POST as replyRoute } from "@/app/api/venue/support/couples/[id]/route";
import { POST as statusRoute } from "@/app/api/venue/support/couples/[id]/status/route";
import { POST as forwardRoute } from "@/app/api/venue/support/couples/[id]/forward/route";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";
import { submitCoupleSupportTicket } from "@/lib/couple/support";

let venueA: string;
let venueB: string;
let eventA: string;
let eventB: string;
let userA: string;
let userB: string;
let tokenA: string;
let tokenB: string;
let ticketA: string;
let ticketB: string;

type Res = { status: number; json: Record<string, unknown> };

async function call(
  handler: (req: NextRequest, ctx: { params: Promise<{ id: string }> | { id: string } }) => Promise<Response>,
  opts: { id?: string; token?: string; body?: unknown; method?: "GET" | "POST" } = {},
): Promise<Res> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers[MANAGER_TOKEN_HEADER] = opts.token;
  const req = new NextRequest("http://localhost/api/venue/support/couples", {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    headers,
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
  const res = await handler(req, { params: { id: opts.id ?? "" } });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}
const listAs = (token?: string) => call(listRoute as never, { token });

async function staff(email: string, venueId: string): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  await admin.from("venue_staff").insert({ user_id: data.user!.id, venue_id: venueId });
  return data.user!.id;
}

async function managerToken(venueId: string, name: string): Promise<string> {
  const id = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: name, p_password: "manager-pass-1", p_is_owner: true })).data as string;
  return (await createManagerElevation(venueId, id, name, true)).token;
}

beforeAll(async () => {
  venueA = (await admin.from("venues").insert({ name: `Couple Tickets A ${stamp}` }).select("id").single()).data!.id;
  venueB = (await admin.from("venues").insert({ name: `Couple Tickets B ${stamp}` }).select("id").single()).data!.id;
  eventA = (await admin.from("events").insert({ venue_id: venueA, couple_names: "Ана и Петар", event_date: "2028-06-01" }).select("id").single()).data!.id;
  eventB = (await admin.from("events").insert({ venue_id: venueB, couple_names: "Туѓ пар", event_date: "2028-06-02" }).select("id").single()).data!.id;
  userA = await staff(EMAIL_A, venueA);
  userB = await staff(EMAIL_B, venueB);
  tokenA = await managerToken(venueA, "Горан");
  tokenB = await managerToken(venueB, "Туѓ менаџер");
  ticketA = (await submitCoupleSupportTicket(eventA, { name: "Ана", problem: `Паркинг ${stamp}`, description: "Има ли паркинг?" })).id;
  ticketB = (await submitCoupleSupportTicket(eventB, { name: "Туѓа", problem: `Туѓо ${stamp}`, description: "Тајна на друг локал" })).id;
}, 60_000);

afterAll(async () => {
  for (const id of [userA, userB]) if (id) await admin.auth.admin.deleteUser(id);
  await admin.from("venues").delete().in("id", [venueA, venueB]);
});

describe("/api/venue/support/couples: who gets in", () => {
  it("refuses a signed-out caller (401), plain staff without a manager login (403), and another venue's manager token (403)", async () => {
    session.email = null;
    expect((await listAs(tokenA)).status).toBe(401);
    session.email = EMAIL_A;
    const plain = await listAs();
    expect(plain.status).toBe(403);
    expect(plain.json.error).toBe("Потребна е најава како менаџер.");
    expect((await listAs(tokenB)).status).toBe(403);
    expect((await call(threadRoute as never, { id: ticketA })).status).toBe(403);
    expect((await call(replyRoute as never, { id: ticketA, body: { body: "x" } })).status).toBe(403);
    expect((await call(forwardRoute as never, { id: ticketA, method: "POST" })).status).toBe(403);
    expect((await call(statusRoute as never, { id: ticketA, body: { status: "done" } })).status).toBe(403);
    expect((await admin.from("support_ticket_messages").select("id").eq("ticket_id", ticketA)).data).toEqual([]);
  });

  it("a manager lists only the venue's own couples' tickets", async () => {
    session.email = EMAIL_A;
    const res = await listAs(tokenA);
    expect(res.status).toBe(200);
    const ids = (res.json.tickets as { id: string }[]).map((t) => t.id);
    expect(ids).toContain(ticketA);
    expect(ids).not.toContain(ticketB);
    expect(JSON.stringify(res.json)).not.toContain("Тајна на друг локал");
  });

  it("another venue's ticket is a 404 for reading, answering, closing and forwarding — and stays untouched", async () => {
    session.email = EMAIL_A;
    expect((await call(threadRoute as never, { id: ticketB, token: tokenA })).status).toBe(404);
    expect((await call(replyRoute as never, { id: ticketB, token: tokenA, body: { body: "hijacked" } })).status).toBe(404);
    expect((await call(statusRoute as never, { id: ticketB, token: tokenA, body: { status: "done" } })).status).toBe(404);
    expect((await call(forwardRoute as never, { id: ticketB, token: tokenA, method: "POST" })).status).toBe(404);
    const row = (await admin.from("support_tickets").select("status, routed_to, venue_unread").eq("id", ticketB).single()).data;
    expect(row).toEqual({ status: "new", routed_to: "venue", venue_unread: true });
    expect((await admin.from("support_ticket_messages").select("id").eq("ticket_id", ticketB)).data).toEqual([]);
    // Venue B's own session and manager can't reach A's ticket either.
    session.email = EMAIL_B;
    expect((await call(threadRoute as never, { id: ticketA, token: tokenB })).status).toBe(404);
  });

  it("rejects a malformed id or status before any lookup", async () => {
    session.email = EMAIL_A;
    expect((await call(threadRoute as never, { id: "not-a-uuid", token: tokenA })).status).toBe(400);
    expect((await call(statusRoute as never, { id: ticketA, token: tokenA, body: { status: "new" } })).status).toBe(400);
    expect((await call(replyRoute as never, { id: ticketA, token: tokenA, body: { body: "   " } })).status).toBe(400);
  });
});

describe("/api/venue/support/couples: the manager's actions", () => {
  it("opens, answers as the manager, closes and forwards — each audited with the manager's name and no text", async () => {
    session.email = EMAIL_A;
    const thread = await call(threadRoute as never, { id: ticketA, token: tokenA });
    expect(thread.status).toBe(200);
    expect(thread.json.ticket).toMatchObject({ id: ticketA, venueUnread: false, coupleNames: "Ана и Петар" });

    const reply = await call(replyRoute as never, { id: ticketA, token: tokenA, body: { body: "  Има, зад салата.  " } });
    expect(reply.status).toBe(200);
    expect(reply.json.message).toMatchObject({ author: "venue", authorName: "Горан", body: "Има, зад салата." });

    const closed = await call(statusRoute as never, { id: ticketA, token: tokenA, body: { status: "done" } });
    expect(closed.status).toBe(200);
    expect(closed.json.ticket).toMatchObject({ status: "done" });

    const forwarded = await call(forwardRoute as never, { id: ticketA, token: tokenA, method: "POST" });
    expect(forwarded.status).toBe(200);
    expect(forwarded.json.ticket).toMatchObject({ routing: "forwarded", forwardedBy: "Горан", status: "in_progress" });
    const again = await call(forwardRoute as never, { id: ticketA, token: tokenA, method: "POST" });
    expect(again.status).toBe(409);
    expect((await call(statusRoute as never, { id: ticketA, token: tokenA, body: { status: "done" } })).status).toBe(409);
    // Still the venue's to read after forwarding.
    expect((await call(threadRoute as never, { id: ticketA, token: tokenA })).status).toBe(200);

    const { data: audit } = await admin
      .from("audit_log")
      .select("action, manager_name, event_id, target_id, details")
      .eq("target_id", ticketA)
      .like("action", "venue_support_ticket_%")
      .order("occurred_at", { ascending: true });
    expect(audit!.map((a) => a.action)).toEqual(["venue_support_ticket_reply", "venue_support_ticket_status", "venue_support_ticket_forwarded"]);
    for (const a of audit!) expect(a).toMatchObject({ manager_name: "Горан", event_id: eventA });
    expect(JSON.stringify(audit)).not.toContain("зад салата");
  });
});
