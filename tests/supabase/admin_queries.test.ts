import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { todayIn } from "@/lib/date";
import { createClient } from "@supabase/supabase-js";

// Every read query calls requireAdmin() first (defense in depth: Next can
// render a page without its layout). requireAdmin needs a Next request
// (cookies/headers), which a DB test doesn't have, so the guard is mocked
// here: it admits by default, and the last test makes it refuse to prove
// each query really goes through it. The guard itself is exercised against
// real Auth in tests/supabase/admin_guard.test.ts (checkAdmin).
const { requireAdmin } = vi.hoisted(() => ({
  requireAdmin: vi.fn(async () => ({ adminUserId: "test-admin", requestId: null })),
}));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin }));

import {
  getOverviewStats, getSignupsByWeek, listVenues, getVenueDetail, getEventDetail, listEvents, listPlans,
  getVenueOverrides, getEventOverrides, listInbox, getContactMessage, getInboxTicket, listAdmins, listAdminTasks, getAdminTask,
  getAdminBadgeCounts, getMaintenanceState, listAudit,
} from "@/lib/admin/queries";

const DAY = 86_400_000;

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let venueId: string;
let staffId: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Query Venue ${stamp}` }).select("id").single()).data!.id;
  staffId = (await admin.auth.admin.createUser({ email: `q-${stamp}@test.local`, password: "query-password-1", email_confirm: true })).data.user!.id;
  await admin.from("venue_staff").insert({ user_id: staffId, venue_id: venueId });
  await admin.from("events").insert({ venue_id: venueId, couple_names: "Q & A", event_date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), contact_email: "secret@example.com" });
  await admin.from("reservations").insert({ venue_id: venueId, room_id: (await admin.from("rooms").insert({ venue_id: venueId, name: "R" }).select("id").single()).data!.id, guest_name: "Тајно Име", phone: "070111", date: "2028-07-01", start_time: "12:00", party_size: 2 });
});
afterAll(async () => {
  await admin.auth.admin.deleteUser(staffId);
  await admin.from("venues").delete().eq("id", venueId);
});

describe("admin read models", () => {
  it("lists and finds venues with counts", async () => {
    const rows = await listVenues({ q: `Query Venue ${stamp}` });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ staffCount: 1, eventCount: 1, planName: "Стандарден", blockedAt: null });
  });

  it("returns venue detail with staff but no private data", async () => {
    const d = await getVenueDetail(venueId);
    expect(d!.staff[0]).toMatchObject({ email: `q-${stamp}@test.local` });
    const raw = JSON.stringify(d);
    expect(raw).not.toContain("secret@example.com");
    expect(raw).not.toContain("Тајно Име");
    expect(raw).not.toContain("070111");
  });

  it("returns venue detail with its managers", async () => {
    const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Власник", p_password: "owner-pass-123", p_is_owner: true })).data as string;
    const d = await getVenueDetail(venueId);
    expect(d!.managers).toContainEqual({ id: managerId, name: "Власник", isOwner: true });
  });

  it("lists events across venues without contact details", async () => {
    const rows = await listEvents({ venueId });
    expect(rows[0]).toMatchObject({ coupleNames: "Q & A", venueName: `Query Venue ${stamp}` });
    expect(JSON.stringify(rows)).not.toContain("secret@example.com");
  });

  it("counts overview numbers and plans", async () => {
    const s = await getOverviewStats();
    expect(s.venues).toBeGreaterThan(0);
    expect(s.upcomingEvents).toBeGreaterThan(0);
    expect(s.signupsByWeek).toHaveLength(4);
    const plans = await listPlans();
    expect(plans.find((p) => p.isDefault)!.venueCount).toBeGreaterThan(0);
  });

  it("buckets a venue created ~1 day ago into the last signup week", async () => {
    // The last bucket (index 3, DEFAULT_SIGNUP_WEEKS=4) must be
    // [now-7d, now) — a venue created yesterday belongs there, not in a
    // bucket that always reads 0.
    const recent = (
      await admin
        .from("venues")
        .insert({ name: `Recent Venue ${stamp}`, created_at: new Date(Date.now() - 1 * DAY).toISOString() })
        .select("id")
        .single()
    ).data!.id;
    try {
      const s = await getOverviewStats();
      const lastBucket = s.signupsByWeek[3];
      expect(lastBucket.count).toBeGreaterThanOrEqual(1);
      expect(lastBucket.week).toBe(todayIn(undefined, new Date(Date.now() - 7 * DAY)));
    } finally {
      await admin.from("venues").delete().eq("id", recent);
    }
  });

  it("getSignupsByWeek buckets venues across a chosen date range", async () => {
    const recent = (
      await admin
        .from("venues")
        .insert({ name: `Ranged Venue ${stamp}`, created_at: new Date(Date.now() - 1 * DAY).toISOString() })
        .select("id")
        .single()
    ).data!.id;
    try {
      const today = new Date().toISOString().slice(0, 10);
      const weekAgo = new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10);
      const weeks = await getSignupsByWeek({ from: weekAgo, to: today });
      expect(weeks.length).toBeGreaterThanOrEqual(1);
      expect(weeks.reduce((sum, w) => sum + w.count, 0)).toBeGreaterThanOrEqual(1);
    } finally {
      await admin.from("venues").delete().eq("id", recent);
    }
  });

  it("labels each week with its Skopje date, also across a clock change, and counts midnight on the right day (T1.5)", async () => {
    // 00:30 on 1 June in Skopje is still 31 May in UTC.
    const { data } = await admin.from("venues").insert({ name: `June Venue ${stamp}`, created_at: "2021-05-31T22:30:00Z" }).select("id").single();
    try {
      expect(await getSignupsByWeek({ from: "2021-06-01", to: "2021-06-10" })).toEqual([{ week: "2021-06-01", count: 1 }, { week: "2021-06-08", count: 0 }]);
      expect((await getSignupsByWeek({ from: "2021-05-25", to: "2021-05-31" })).map((w) => w.count)).toEqual([0]);
      expect((await getSignupsByWeek({ from: "2021-10-25", to: "2021-11-14" })).map((w) => w.week)).toEqual(["2021-10-25", "2021-11-01", "2021-11-08"]);
    } finally {
      await admin.from("venues").delete().eq("id", data!.id);
    }
  });

  it("treats a non-UUID id as not found instead of erroring", async () => {
    expect(await getVenueDetail("not-a-uuid")).toBeNull();
    expect(await getEventDetail("not-a-uuid")).toBeNull();
  });

  it("refuses every query when the admin guard refuses", async () => {
    const refusal = new Error("Admin access required.");
    const queries: (() => Promise<unknown>)[] = [
      () => getOverviewStats(), () => getSignupsByWeek({ from: "2028-01-01", to: "2028-01-07" }), () => listVenues({}), () => getVenueDetail(venueId), () => listEvents({}),
      () => getEventDetail(venueId), () => listPlans(), () => getVenueOverrides(venueId), () => getEventOverrides(venueId),
      () => listInbox({}), () => getContactMessage(venueId), () => getInboxTicket(venueId), () => listAdmins(),
      () => listAdminTasks(venueId, {}), () => getAdminTask(venueId), () => getAdminBadgeCounts(venueId),
      () => getMaintenanceState(), () => listAudit({}),
    ];
    for (const q of queries) {
      requireAdmin.mockRejectedValueOnce(refusal);
      await expect(q()).rejects.toBe(refusal);
    }
  });
});
