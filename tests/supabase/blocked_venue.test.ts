import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createCoupleSession } from "@/lib/couple/session-token";
import { validateAndRenewCoupleSession } from "@/lib/couple/session-verify";
import { POST as login } from "@/app/api/couple/login/route";
import { POST as rsvp } from "@/app/api/invite/[slug]/rsvp/route";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { getVenueAccess } from "@/lib/venue/venue-access";
import { getCurrentVenue } from "@/lib/venue/current-venue";

// The venue privacy routes authenticate through the cookie-bound server
// client; here it is a supabase-js client signed in as the test's staff user
// (same pattern as tests/supabase/privacy.test.ts).
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => session.client }));

import { GET as exportRoute, POST as exportPostRoute } from "@/app/api/venue/privacy/export/route";
import { POST as eraseRoute } from "@/app/api/venue/privacy/erase-event/route";
import { POST as deleteRoute } from "@/app/api/venue/privacy/delete-account/route";
import { POST as supportRoute } from "@/app/api/venue/support/route";
import { GET as supportThreadRoute } from "@/app/api/venue/support/[id]/route";

// Admin spec D8: a blocked venue's staff lose access (RLS + BlockedScreen) and
// its couples lose access (session refused, login answers the blocked
// message), but guests can still open the invitation and RSVP.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let venueId: string;
let eventId: string;
let staffId: string;
const slug = `blk${stamp}`.slice(0, 20);

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Blocked Venue" }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Blk & Test", event_date: "2028-06-01" }).select("id").single()).data!.id;
  const { error: credError } = await admin.rpc("create_event_credentials", {
    p_event_id: eventId,
    p_username: `blk-${stamp}`,
    p_password: "long-enough-77",
  });
  if (credError) throw credError;
  await admin.from("event_invitations").insert({ event_id: eventId, template_id: "romantic-floral", public_slug: slug });
  staffId = (await admin.auth.admin.createUser({ email: `blk-${stamp}@test.local`, password: "staff-password-9", email_confirm: true })).data.user!.id;
  await admin.from("venue_staff").insert({ user_id: staffId, venue_id: venueId });
  // Block AFTER the event/credentials/invitation exist, so the fixtures
  // themselves are created against an un-blocked venue. Written the old way
  // (blocked_at) on purpose: 0205 keeps it working by moving restriction too.
  await admin.from("venues").update({ blocked_at: new Date().toISOString(), blocked_reason: "неплатено" }).eq("id", venueId);
});

afterAll(async () => {
  await admin.auth.admin.deleteUser(staffId);
  await admin.from("venues").delete().eq("id", venueId);
});

describe("blocked venue (spec D8)", () => {
  it("a block written to blocked_at is the 'blocked' level (0205)", async () => {
    expect((await admin.from("venues").select("restriction, restriction_reason").eq("id", venueId).single()).data).toEqual({
      restriction: "blocked",
      restriction_reason: "неплатено",
    });
  });

  it("staff see no venue data", async () => {
    const c = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await c.auth.signInWithPassword({ email: `blk-${stamp}@test.local`, password: "staff-password-9" });
    expect((await c.from("events").select("id").eq("venue_id", venueId)).data).toEqual([]);
  });

  it("getVenueAccess reports blocked staff as blocked, with the reason, not as no-staff", async () => {
    const c = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await c.auth.signInWithPassword({ email: `blk-${stamp}@test.local`, password: "staff-password-9" });
    expect(await getVenueAccess(c)).toEqual({ status: "blocked", reason: "неплатено", venueId, deletionScheduledFor: null });
  });

  it("couple sessions are refused and login answers the blocked message", async () => {
    const { token } = await createCoupleSession(eventId);
    expect(await validateAndRenewCoupleSession(token)).toBeNull();
    const res = await login(
      new NextRequest("http://localhost/api/couple/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": `blk-${stamp}` },
        body: JSON.stringify({ username: `blk-${stamp}`, password: "long-enough-77" }),
      }),
    );
    expect(res.status).toBe(403);
    // Group E decision 4: a clear message — the guests' side keeps working.
    expect((await res.json()).error).toBe(
      "Пристапот на локалот е привремено оневозможен. Вашата покана и одговорите на гостите и понатаму работат.",
    );
  });

  // Review fix: an event whose access has ended (or was erased) hears that it ended — never "your invitation still works".
  it("a closed event's couple gets the closed message, not the blocked one", async () => {
    const closedId = (
      await admin
        .from("events")
        .insert({ venue_id: venueId, couple_names: "Closed & Test", event_date: "2025-01-10", couple_access_until: "2025-07-10" })
        .select("id")
        .single()
    ).data!.id as string;
    const { error } = await admin.rpc("create_event_credentials", { p_event_id: closedId, p_username: `blk-closed-${stamp}`, p_password: "long-enough-77" });
    if (error) throw error;
    const res = await login(
      new NextRequest("http://localhost/api/couple/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": `blk-c-${stamp}` },
        body: JSON.stringify({ username: `blk-closed-${stamp}`, password: "long-enough-77" }),
      }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("Пристапот до овој настан заврши. За прашања контактирајте го локалот.");
  });

  it("guests can still RSVP", async () => {
    const res = await rsvp(
      new NextRequest(`http://localhost/api/invite/${slug}/rsvp`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": `blk-g-${stamp}` },
        body: JSON.stringify({ full_name: "Гостин", attending: true }),
      }),
      { params: { slug } },
    );
    expect(res.status).toBe(200);
  });

  it("getCurrentVenue resolves blocked staff to no venue (no „Локал“ placeholder)", async () => {
    const c = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await c.auth.signInWithPassword({ email: `blk-${stamp}@test.local`, password: "staff-password-9" });
    expect(await getCurrentVenue(c)).toBeNull();
  });

  // Controller ruling: a blocked venue loses the self-service privacy
  // actions (erase, delete) and Поставки's export; the platform admin
  // handles such requests. The routes answer exactly as they do for
  // non-staff. The owner's export from BlockedScreen is below.
  it("refuses blocked staff on the venue privacy routes and changes nothing", async () => {
    const c = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await c.auth.signInWithPassword({ email: `blk-${stamp}@test.local`, password: "staff-password-9" });
    session.client = c;
    const post = (path: string, body: unknown) =>
      new NextRequest(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

    expect((await exportRoute(new NextRequest("http://localhost/api/venue/privacy/export"))).status).toBe(401);
    expect((await eraseRoute(post("/api/venue/privacy/erase-event", { event_id: eventId, confirm: "Blk & Test" }), { params: {} })).status).toBe(401);
    expect((await deleteRoute(post("/api/venue/privacy/delete-account", { confirm: "Blocked Venue" }), { params: {} })).status).toBe(401);

    expect((await admin.from("events").select("couple_names").eq("id", eventId).single()).data!.couple_names).toBe("Blk & Test");
    expect((await admin.from("venues").select("id").eq("id", venueId)).data).toHaveLength(1);
  });

  // Group E decision 4: the owner can always export a blocked venue's data
  // from BlockedScreen, with the owner password (before it, only while a
  // deletion was scheduled, 0172).
  it("lets the owner export a blocked venue with the owner password", async () => {
    const c = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await c.auth.signInWithPassword({ email: `blk-${stamp}@test.local`, password: "staff-password-9" });
    session.client = c;
    await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Сопственик Блк", p_password: "owner-pass-blk1", p_is_owner: true });
    const exportPost = (password: string) =>
      exportPostRoute(
        new NextRequest("http://localhost/api/venue/privacy/export", {
          method: "POST",
          headers: { "content-type": "application/json", "x-real-ip": `blk-export-${stamp}` },
          body: JSON.stringify({ password }),
        }),
        { params: Promise.resolve({}) } as never,
      );

    expect((await exportPost("wrong-password")).status).toBe(401);
    const res = await exportPost("owner-pass-blk1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="podatoci-/);
    expect(JSON.stringify(await res.json())).toContain("Blk & Test");
  });

  // Group E decision 4: support tickets stay open for a blocked venue.
  it("lets blocked staff open a support ticket, and their manager read it (T1.3)", async () => {
    const c = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await c.auth.signInWithPassword({ email: `blk-${stamp}@test.local`, password: "staff-password-9" });
    session.client = c;
    const res = await supportRoute(
      new NextRequest("http://localhost/api/venue/support", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Сопственик", problem: "Блокирани сме", description: "Платено е, ве молам одблокирајте." }),
      }),
      { params: {} },
    );
    expect(res.status).toBe(200);
    const { ticket } = await res.json();
    const { data } = await admin.from("support_tickets").select("venue_id").eq("id", ticket.id).single();
    expect(data!.venue_id).toBe(venueId);
    const read = (headers?: Record<string, string>) =>
      supportThreadRoute(new NextRequest(`http://localhost/api/venue/support/${ticket.id}`, { headers }), { params: { id: ticket.id } });
    const { data: owner } = await admin.from("venue_managers").select("id, name").eq("venue_id", venueId).eq("is_owner", true).maybeSingle();
    expect(owner).not.toBeNull();
    expect((await read()).status).toBe(403);
    const { token } = await createManagerElevation(venueId, owner!.id, owner!.name, true);
    expect((await read({ "x-venue-manager-token": token })).status).toBe(200);
  });

  it("staff cannot unblock or change the plan themselves", async () => {
    const c = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await c.auth.signInWithPassword({ email: `blk-${stamp}@test.local`, password: "staff-password-9" });
    await c.from("venues").update({ blocked_at: null }).eq("id", venueId);
    await c.from("venues").update({ restriction: "none" }).eq("id", venueId);
    const { data } = await admin.from("venues").select("blocked_at, restriction").eq("id", venueId).single();
    expect(data!.blocked_at).not.toBeNull();
    expect(data!.restriction).toBe("blocked");
  });
});
