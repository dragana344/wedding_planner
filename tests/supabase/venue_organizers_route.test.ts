import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let venueId: string;
let otherVenueId: string;
let userId: string;
let managerToken: string;
let eventId: string;
let otherEventId: string;
let organizerId: string;
const EMAIL = `organizers-route-${stamp}@test.local`;
const PASSWORD = "staff-password-123";

vi.mock("@/lib/supabase/server", async () => {
  const { createClient: create } = await import("@supabase/supabase-js");
  return {
    createServerSupabaseClient: async () => {
      const c = create(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      await c.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
      return c;
    },
  };
});

import { GET as listRoute, POST as createRoute } from "@/app/api/venue/events/[eventId]/organizers/route";
import { PATCH as resetRoute, DELETE as removeRoute } from "@/app/api/venue/events/[eventId]/organizers/[organizerId]/route";
import { POST as sharedRoute } from "@/app/api/venue/events/[eventId]/organizers/shared-login/route";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { createEventCredentials } from "@/lib/venue/credentials";
import { createOrganizer } from "@/lib/couple/organizers";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";

function req(path: string, method: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers[MANAGER_TOKEN_HEADER] = token;
  return new NextRequest(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const listCtx = (e: string) => ({ params: Promise.resolve({ eventId: e }) });
const itemCtx = (e: string, o: string) => ({ params: Promise.resolve({ eventId: e, organizerId: o }) });

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Organizers Venue ${stamp}` }).select("id").single()).data!.id;
  otherVenueId = (await admin.from("venues").insert({ name: `Organizers Other Venue ${stamp}` }).select("id").single()).data!.id;
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId });
  const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Тест Менаџер", p_password: "manager-pass-1", p_is_owner: true })).data as string;
  managerToken = (await createManagerElevation(venueId, managerId, "Тест Менаџер", true)).token;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Пар Еден", event_date: "2027-02-01" }).select("id").single()).data!.id;
  await createEventCredentials(eventId, `par-eden-${stamp}`, "original-password-1", admin);
  otherEventId = (await admin.from("events").insert({ venue_id: otherVenueId, couple_names: "Пар Два", event_date: "2027-02-01" }).select("id").single()).data!.id;
  await createEventCredentials(otherEventId, `par-dva-${stamp}`, "original-password-2", admin);
  const org = await createOrganizer(eventId, { full_name: "Ана Петрова", email: "ana@test.mk", username: `ana-${stamp}`, password: "organizer-pass-1" });
  organizerId = org.id;
});
afterAll(async () => {
  if (userId) await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().eq("id", venueId);
  await admin.from("venues").delete().eq("id", otherVenueId);
});

describe("venue organizer routes", () => {
  it("refuse without a manager token", async () => {
    expect((await listRoute(req(`/x`, "GET"), listCtx(eventId))).status).toBe(403);
    expect((await resetRoute(req(`/x`, "PATCH", { password: "fresh-password-1" }), itemCtx(eventId, organizerId))).status).toBe(403);
    expect((await removeRoute(req(`/x`, "DELETE"), itemCtx(eventId, organizerId))).status).toBe(403);
  });

  it("refuse another venue's event", async () => {
    expect((await listRoute(req(`/x`, "GET", undefined, managerToken), listCtx(otherEventId))).status).toBe(404);
    expect((await removeRoute(req(`/x`, "DELETE", undefined, managerToken), itemCtx(otherEventId, organizerId))).status).toBe(404);
  });

  it("a venue manager adds an organizer (audited as staff), retires the shared login only with an organizer, and restores it", async () => {
    // An event of its own so the shared login state is deterministic.
    const ev = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Пар Три", event_date: "2027-03-01" }).select("id").single()).data!.id;
    const sharedUser = `par-tri-${stamp}`;
    await createEventCredentials(ev, sharedUser, "shared-password-3", admin);
    const login = async (u: string, p: string) => (await admin.rpc("verify_couple_login", { p_username: u, p_password: p })).data?.[0];

    const noOrg = await sharedRoute(req(`/x`, "POST", { retired: true }, managerToken), listCtx(ev));
    expect(noOrg.status).toBe(400);
    expect(((await noOrg.json()) as { error: string }).error).toBe("Прво додадете барем еден организатор.");
    expect(await login(sharedUser, "shared-password-3")).toMatchObject({ event_id: ev });

    expect((await createRoute(req(`/x`, "POST", { full_name: "Мила", email: "bad" , username: `mila-${stamp}`, password: "organizer-pass-2" }, managerToken), listCtx(ev))).status).toBe(400);
    const created = await createRoute(req(`/x`, "POST", { full_name: "Мила Јовановска", email: "mila@test.mk", party: "bride", username: `mila-${stamp}`, password: "organizer-pass-2" }, managerToken), listCtx(ev));
    expect(created.status).toBe(201);
    const { organizer } = (await created.json()) as { organizer: { id: string; party: string } };
    expect(organizer.party).toBe("bride");
    const { data: audit } = await admin.from("audit_log").select("actor_type, manager_name").eq("event_id", ev).eq("action", "couple_organizer_added");
    expect(audit).toEqual([{ actor_type: "staff", manager_name: "Тест Менаџер" }]);
    // Same role twice is refused with the DB's message.
    const dup = await createRoute(req(`/x`, "POST", { full_name: "Друга", email: "d@test.mk", party: "bride", username: `dr-${stamp}`, password: "organizer-pass-3" }, managerToken), listCtx(ev));
    expect(dup.status).toBe(400);
    expect(((await dup.json()) as { error: string }).error).toBe("Оваа улога е веќе зафатена.");

    const list = (await (await listRoute(req(`/x`, "GET", undefined, managerToken), listCtx(ev))).json()) as { shared: { username: string; retired: boolean } | null };
    expect(list.shared).toEqual({ username: sharedUser, retired: false });

    expect((await sharedRoute(req(`/x`, "POST", { retired: true }, managerToken), listCtx(ev))).status).toBe(200);
    expect(await login(sharedUser, "shared-password-3")).toMatchObject({ event_id: null, error_code: "invalid" });
    expect(await login(`mila-${stamp}`, "organizer-pass-2")).toMatchObject({ event_id: ev });
    expect(((await (await listRoute(req(`/x`, "GET", undefined, managerToken), listCtx(ev))).json()) as { shared: { retired: boolean } }).shared.retired).toBe(true);

    expect((await sharedRoute(req(`/x`, "POST", { retired: false }, managerToken), listCtx(ev))).status).toBe(200);
    expect(await login(sharedUser, "shared-password-3")).toMatchObject({ event_id: ev });
  });

  it("organizer create and shared-login routes refuse without a manager token and for another venue's event", async () => {
    const body = { full_name: "Х", email: "x@test.mk", username: `x-${stamp}`, password: "organizer-pass-9" };
    expect((await createRoute(req(`/x`, "POST", body), listCtx(eventId))).status).toBe(403);
    expect((await sharedRoute(req(`/x`, "POST", { retired: true }), listCtx(eventId))).status).toBe(403);
    expect((await createRoute(req(`/x`, "POST", body, managerToken), listCtx(otherEventId))).status).toBe(404);
    expect((await sharedRoute(req(`/x`, "POST", { retired: true }, managerToken), listCtx(otherEventId))).status).toBe(404);
    expect((await sharedRoute(req(`/x`, "POST", { retired: "yes" }, managerToken), listCtx(eventId))).status).toBe(400);
  });

  it("lists, resets the password and removes", async () => {
    const list = await listRoute(req(`/x`, "GET", undefined, managerToken), listCtx(eventId));
    expect(list.status).toBe(200);
    expect(((await list.json()) as { organizers: { id: string }[] }).organizers.map((o) => o.id)).toContain(organizerId);
    const reset = await resetRoute(req(`/x`, "PATCH", { password: "fresh-password-1" }, managerToken), itemCtx(eventId, organizerId));
    expect(reset.status).toBe(200);
    const short = await resetRoute(req(`/x`, "PATCH", { password: "x" }, managerToken), itemCtx(eventId, organizerId));
    expect(short.status).toBe(400);
    const del = await removeRoute(req(`/x`, "DELETE", undefined, managerToken), itemCtx(eventId, organizerId));
    expect(del.status).toBe(200);
    const again = await removeRoute(req(`/x`, "DELETE", undefined, managerToken), itemCtx(eventId, organizerId));
    expect(again.status).toBe(404);
  });
});
