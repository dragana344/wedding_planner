import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";

// 0220: the bride/groom label, required e-mail, retiring the shared couple login.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const RUN = `pt${Date.now().toString(36)}`;
const PW = "organizer-pass-123";
let venueId: string;

async function newEvent(name: string) {
  const { data } = await admin.from("events").insert({ venue_id: venueId, couple_names: name, event_date: "2027-07-01" }).select("id").single();
  return data!.id as string;
}
const create = (event: string, username: string, o: { name?: string; email?: string; party?: string; manager?: string | null } = {}) =>
  admin.rpc("create_event_organizer", {
    p_event_id: event, p_full_name: o.name ?? "Ана", p_email: o.email ?? "ana@example.com", p_phone: "", p_party: o.party ?? "",
    p_username: username, p_password: PW, p_manager_name: o.manager ?? null,
  });
async function login(username: string, password: string) {
  const { data, error } = await admin.rpc("verify_couple_login", { p_username: username, p_password: password });
  if (error) throw error;
  return data[0];
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "0220 Venue" }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("0220", () => {
  it("one organizer is enough; the second takes the other role; a role is taken once", async () => {
    const ev = await newEvent("0220-party");
    expect((await create(ev, `${RUN}-b`, { party: "bride" })).error).toBeNull();
    expect((await create(ev, `${RUN}-b2`, { party: "bride" })).error?.message).toContain("Оваа улога е веќе зафатена");
    expect((await create(ev, `${RUN}-g`, { name: "Марко", party: "groom" })).error).toBeNull();
    const { data } = await admin.from("event_co_organizers").select("party").eq("event_id", ev).eq("access", "full").order("party");
    expect(data!.map((r) => r.party)).toEqual(["bride", "groom"]);
    // The unique index also holds against a direct insert.
    expect((await admin.from("event_co_organizers").update({ party: "groom" }).eq("event_id", ev).eq("party", "bride")).error).not.toBeNull();
  });

  it("an organizer without a role is fine (non-wedding)", async () => {
    const ev = await newEvent("0220-norole");
    expect((await create(ev, `${RUN}-n`)).error).toBeNull();
  });

  it("requires an e-mail when an organizer is created", async () => {
    const ev = await newEvent("0220-email");
    expect((await create(ev, `${RUN}-e0`, { email: "  " })).error?.message).toContain("е-пошта");
    expect((await create(ev, `${RUN}-e1`)).error).toBeNull();
  });

  it("attributes an organizer the venue's manager creates to the venue", async () => {
    const ev = await newEvent("0220-venue");
    await create(ev, `${RUN}-vm`, { manager: "Менаџер Марко" });
    const { data } = await admin.from("audit_log").select("actor_type, manager_name").eq("event_id", ev).eq("action", "couple_organizer_added");
    expect(data).toEqual([{ actor_type: "staff", manager_name: "Менаџер Марко" }]);
  });

  it("retires the shared login only when an organizer exists; the retired login is refused, the organizer still works; restore brings it back", async () => {
    const ev = await newEvent("0220-retire");
    await admin.rpc("create_event_credentials", { p_event_id: ev, p_username: `${RUN}-shared`, p_password: "shared-password-1" });
    const retire = (r: boolean) => admin.rpc("venue_set_shared_login_retired", { p_event_id: ev, p_retired: r, p_manager_name: "Менаџер Марко" });
    expect((await retire(true)).error?.message).toContain("Прво додадете барем еден организатор");
    expect(await login(`${RUN}-shared`, "shared-password-1")).toMatchObject({ event_id: ev });

    await create(ev, `${RUN}-org`);
    const { data: orgRow } = await admin.from("event_co_organizers").select("id").eq("username", `${RUN}-org`).single();
    await admin.from("couple_sessions").insert([
      { token: `${RUN}-sh`, event_id: ev, organizer_id: null, expires_at: new Date(Date.now() + 86_400_000).toISOString() },
      { token: `${RUN}-og`, event_id: ev, organizer_id: orgRow!.id, expires_at: new Date(Date.now() + 86_400_000).toISOString() },
    ]);
    expect((await retire(true)).error).toBeNull();
    expect(await login(`${RUN}-shared`, "shared-password-1")).toMatchObject({ event_id: null, error_code: "invalid" });
    expect(await login(`${RUN}-org`, PW)).toMatchObject({ event_id: ev, error_code: null });
    const { data: left } = await admin.from("couple_sessions").select("token").eq("event_id", ev);
    expect(left!.map((r) => r.token)).toEqual([`${RUN}-og`]);
    // A refused retired login does not count towards a lockout.
    for (let i = 0; i < 6; i++) await login(`${RUN}-shared`, "shared-password-1");
    expect((await admin.from("event_credentials").select("failed_attempts, locked_until").eq("event_id", ev).single()).data).toEqual({ failed_attempts: 0, locked_until: null });

    expect((await retire(false)).error).toBeNull();
    expect(await login(`${RUN}-shared`, "shared-password-1")).toMatchObject({ event_id: ev });
    const { data: audit } = await admin.from("audit_log").select("action, actor_type, manager_name").eq("event_id", ev).in("action", ["couple_shared_login_retired", "couple_shared_login_restored"]);
    expect(audit!.map((r) => r.action).sort()).toEqual(["couple_shared_login_restored", "couple_shared_login_retired"]);
    expect(audit!.every((r) => r.actor_type === "staff" && r.manager_name === "Менаџер Марко")).toBe(true);
  });

  it("is service-role only", async () => {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const ev = await newEvent("0220-anon");
    expect((await anon.rpc("venue_set_shared_login_retired", { p_event_id: ev, p_retired: true, p_manager_name: "x" })).error).not.toBeNull();
  });
});
