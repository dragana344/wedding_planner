import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";

// 0217: up to two equal "full" organizers per event, each with their own login
// in event_co_organizers (access = 'full'), next to the shared login. (The
// side-limited co-organizer is retired, 0226: see 0061_co_organizers.test.ts.)

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const RUN = `og${Date.now().toString(36)}`;
const PW = "organizer-pass-123";
let venueId: string;
let eventId: string;

async function newEvent(name: string) {
  const { data } = await admin.from("events").insert({ venue_id: venueId, couple_names: name, event_date: "2027-06-01" }).select("id").single();
  return data!.id as string;
}
const create = (event: string, username: string, name = "Ана Петрова", password = PW, email = "ana@example.com", phone = "070 111 222") =>
  admin.rpc("create_event_organizer", { p_event_id: event, p_full_name: name, p_email: email, p_party: "", p_phone: phone, p_username: username, p_password: password });
async function login(username: string, password: string) {
  const { data, error } = await admin.rpc("verify_couple_login", { p_username: username, p_password: password });
  if (error) throw error;
  return data[0];
}
async function audit(event: string, action: string) {
  const { data } = await admin.from("audit_log").select("*").eq("event_id", event).eq("action", action);
  return data ?? [];
}

beforeAll(async () => {
  const { data: venue } = await admin.from("venues").insert({ name: "0217 Venue" }).select("id").single();
  venueId = venue!.id;
  eventId = await newEvent("0217");
  const { error } = await admin.rpc("create_event_credentials", { p_event_id: eventId, p_username: `${RUN}-main`, p_password: "main-password-123" });
  if (error) throw error;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("0217: full organizers", () => {
  it("creates a full organizer with own login, contact details and a bcrypt hash; side stays null", async () => {
    const { data: id, error } = await create(eventId, `${RUN}-a`);
    expect(error).toBeNull();
    const { data: row } = await admin.from("event_co_organizers").select("*").eq("id", id).single();
    expect(row).toMatchObject({ event_id: eventId, access: "full", side: null, full_name: "Ана Петрова", email: "ana@example.com", phone: "070 111 222", username: `${RUN}-a` });
    expect(row!.password_hash).toMatch(/^\$2[aby]\$10\$/);
  });

  it("allows exactly two per event, and a third is refused", async () => {
    expect((await create(eventId, `${RUN}-b`, "Борис Илиев")).error).toBeNull();
    const third = await create(eventId, `${RUN}-c`, "Трета Личност");
    expect(third.error?.message).toContain("Најмногу двајца организатори");
    const { data } = await admin.from("event_co_organizers").select("id").eq("event_id", eventId).eq("access", "full");
    expect(data).toHaveLength(2);
  });

  it("two simultaneous creates for one event never end with more than two", async () => {
    const ev = await newEvent("0217-race");
    const results = await Promise.all([1, 2, 3, 4].map((i) => create(ev, `${RUN}-race${i}`, `Гостин ${i}`)));
    expect(results.filter((r) => !r.error)).toHaveLength(2);
    const { data } = await admin.from("event_co_organizers").select("id").eq("event_id", ev).eq("access", "full");
    expect(data).toHaveLength(2);
  });

  it("keeps the shared login alongside, and tells it apart from an organizer at login", async () => {
    const { data: a } = await admin.from("event_co_organizers").select("id").eq("username", `${RUN}-a`).single();
    expect(await login(`${RUN}-main`, "main-password-123")).toEqual({ event_id: eventId, organizer_id: null, side: null, error_code: null });
    expect(await login(`${RUN}-a`, PW)).toEqual({ event_id: eventId, organizer_id: a!.id, side: null, error_code: null });
  });

  it("shares one username space with the shared login", async () => {
    const ev = await newEvent("0217-names");
    expect((await create(ev, `${RUN}-main`)).error?.message).toContain("Корисничкото име е зафатено");
    expect((await create(ev, `${RUN}-a`)).error?.message).toContain("Корисничкото име е зафатено");
    expect((await admin.rpc("create_event_credentials", { p_event_id: ev, p_username: `${RUN}-b`, p_password: "main-password-123" })).error?.message).toContain("зафатено");
  });

  it("rejects a short password and a missing name", async () => {
    const ev = await newEvent("0217-validate");
    expect((await create(ev, `${RUN}-short`, "Некој", "short")).error?.message).toContain("најмалку 10 знаци");
    expect((await create(ev, `${RUN}-noname`, "   ")).error?.message).toContain("име");
  });

  it("locks an organizer after 5 wrong passwords, and the other organizer is unaffected", async () => {
    const ev = await newEvent("0217-lock");
    await create(ev, `${RUN}-l1`, "Прв");
    await create(ev, `${RUN}-l2`, "Втор");
    for (let i = 0; i < 5; i++) await login(`${RUN}-l1`, "wrong-password");
    expect(await login(`${RUN}-l1`, PW)).toMatchObject({ event_id: null, error_code: "locked" });
    expect(await login(`${RUN}-l2`, PW)).toMatchObject({ event_id: ev, error_code: null });
  });

  it("changes only their own password and signs out only their own other sessions", async () => {
    const ev = await newEvent("0217-pw");
    const { data: id1 } = await create(ev, `${RUN}-p1`, "Прв");
    const { data: id2 } = await create(ev, `${RUN}-p2`, "Втор");
    await admin.rpc("create_event_credentials", { p_event_id: ev, p_username: `${RUN}-pmain`, p_password: "main-password-123" });
    const exp = new Date(Date.now() + 86_400_000).toISOString();
    await admin.from("couple_sessions").insert([
      { token: `${RUN}-s1a`, event_id: ev, organizer_id: id1, expires_at: exp },
      { token: `${RUN}-s1b`, event_id: ev, organizer_id: id1, expires_at: exp },
      { token: `${RUN}-s2`, event_id: ev, organizer_id: id2, expires_at: exp },
      { token: `${RUN}-sm`, event_id: ev, organizer_id: null, expires_at: exp },
    ]);
    const { data: res, error } = await admin.rpc("change_couple_password", { p_event_id: ev, p_organizer_id: id1, p_current: PW, p_new: "brand-new-pass-1", p_keep_session: `${RUN}-s1a` });
    expect(error).toBeNull();
    expect(res).toBeNull();
    const { data: left } = await admin.from("couple_sessions").select("token").eq("event_id", ev);
    expect(left!.map((r) => r.token).sort()).toEqual([`${RUN}-s1a`, `${RUN}-s2`, `${RUN}-sm`].sort());
    expect(await login(`${RUN}-p1`, "brand-new-pass-1")).toMatchObject({ event_id: ev });
    expect(await login(`${RUN}-p2`, PW)).toMatchObject({ event_id: ev });
    // One audit row for the own change (the trigger stands down), none for a reset.
    expect(await audit(ev, "couple_password_changed")).toHaveLength(1);
    expect(await audit(ev, "couple_organizer_password_reset")).toHaveLength(0);
  });

  it("audits creation, profile edits (field names only) and a reset by someone else, never storing contact data", async () => {
    const ev = await newEvent("0217-audit");
    const { data: id } = await create(ev, `${RUN}-au`, "Секретно Име", PW, "secret@example.com", "070 999 888");
    await admin.from("event_co_organizers").update({ phone: "071 000 000", email: "new-secret@example.com" }).eq("id", id);
    await admin.rpc("reset_co_organizer_password", { p_id: id, p_password: "reset-by-venue-1" });
    await admin.from("event_co_organizers").delete().eq("id", id);

    const added = await audit(ev, "couple_organizer_added");
    const edited = await audit(ev, "couple_organizer_profile_updated");
    const reset = await audit(ev, "couple_organizer_password_reset");
    const removed = await audit(ev, "couple_organizer_removed");
    expect([added.length, edited.length, reset.length, removed.length]).toEqual([1, 1, 1, 1]);
    expect(added[0]).toMatchObject({ target_id: id, actor_type: "couple", venue_id: venueId });
    expect(edited[0].details).toEqual({ fields: ["email", "phone"] });
    const everything = JSON.stringify([added, edited, reset, removed]);
    for (const secret of ["Секретно", "secret@", "070 999", "071 000", "reset-by-venue"]) expect(everything).not.toContain(secret);
  });

  it("cannot be turned into another kind or moved to another event", async () => {
    const ev = await newEvent("0217-fixed");
    const other = await newEvent("0217-fixed2");
    const { data: id } = await create(ev, `${RUN}-fx`);
    expect((await admin.from("event_co_organizers").update({ access: "side", side: "bride", full_name: null }).eq("id", id)).error).not.toBeNull();
    expect((await admin.from("event_co_organizers").update({ event_id: other }).eq("id", id)).error).not.toBeNull();
  });

  it("ends an organizer's sessions when removed, and is erased with the event's personal data", async () => {
    const ev = await newEvent("0217-erase");
    const { data: id } = await create(ev, `${RUN}-er`);
    const planted = await admin.from("couple_sessions").insert({ token: `${RUN}-ertok`, event_id: ev, organizer_id: id, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
    expect(planted.error).toBeNull();
    expect((await admin.from("couple_sessions").select("token").eq("token", `${RUN}-ertok`)).data).toHaveLength(1);
    await admin.from("events").update({ personal_data_erased_at: new Date().toISOString() }).eq("id", ev);
    expect((await admin.from("event_co_organizers").select("id").eq("event_id", ev)).data).toEqual([]);
    expect((await admin.from("couple_sessions").select("token").eq("token", `${RUN}-ertok`)).data).toEqual([]);
  });

  it("lets the event be deleted while it has organizers (no dangling audit failure)", async () => {
    const ev = await newEvent("0217-delete");
    await create(ev, `${RUN}-dl`);
    expect((await admin.from("events").delete().eq("id", ev)).error).toBeNull();
  });

  it("is admin-unlockable like the other couple logins", async () => {
    const ev = await newEvent("0217-unlock");
    await create(ev, `${RUN}-ul`);
    for (let i = 0; i < 5; i++) await login(`${RUN}-ul`, "wrong-password");
    await admin.rpc("admin_unlock_couple_login", { p_event_id: ev });
    expect(await login(`${RUN}-ul`, PW)).toMatchObject({ event_id: ev, error_code: null });
  });

  it("is not creatable or readable by the anon or authenticated roles", async () => {
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    const email = `${RUN}-authed@example.com`;
    const password = "authed-user-pass-1";
    const { data: created, error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    expect(createError).toBeNull();
    try {
      const authed = createClient(url, anonKey, { auth: { persistSession: false } });
      const signedIn = await authed.auth.signInWithPassword({ email, password });
      expect(signedIn.error).toBeNull();
      expect(signedIn.data.session).not.toBeNull();
      for (const client of [anon, authed]) {
        const made = await client.rpc("create_event_organizer", { p_event_id: eventId, p_full_name: "X", p_email: "o@example.com", p_party: "", p_phone: "", p_username: `${RUN}-x`, p_password: "long-enough-pw" });
        expect(made.error).not.toBeNull();
        expect((await client.from("event_co_organizers").select("*")).error).not.toBeNull();
      }
      const { data: leaked } = await admin.from("event_co_organizers").select("id").eq("username", `${RUN}-x`);
      expect(leaked).toEqual([]);
    } finally {
      await admin.auth.admin.deleteUser(created.user!.id);
    }
  });

  it("attributes a venue manager's reset and removal to the venue (manager name), not the couple; a no-op profile save writes nothing", async () => {
    const ev = await newEvent("0217-venue");
    const { data: id } = await create(ev, `${RUN}-vn`);
    const planted = await admin.from("couple_sessions").insert({ token: `${RUN}-vntok`, event_id: ev, organizer_id: id, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
    expect(planted.error).toBeNull();
    expect((await admin.from("couple_sessions").select("token").eq("token", `${RUN}-vntok`)).data).toHaveLength(1);
    // Saving the same details again changes nothing and is not audited.
    await admin.from("event_co_organizers").update({ full_name: "Ана Петрова" }).eq("id", id);
    expect(await audit(ev, "couple_organizer_profile_updated")).toHaveLength(0);

    const other = await newEvent("0217-venue-other");
    expect((await admin.rpc("venue_reset_event_organizer", { p_event_id: other, p_id: id, p_password: "venue-reset-pw-1", p_manager_name: "Менаџер Марко" })).data).toBe(false);
    expect((await admin.rpc("venue_reset_event_organizer", { p_event_id: ev, p_id: id, p_password: "venue-reset-pw-1", p_manager_name: "Менаџер Марко" })).data).toBe(true);
    expect((await admin.from("couple_sessions").select("token").eq("token", `${RUN}-vntok`)).data).toEqual([]);
    expect(await login(`${RUN}-vn`, "venue-reset-pw-1")).toMatchObject({ event_id: ev });
    expect((await admin.rpc("venue_remove_event_organizer", { p_event_id: other, p_id: id, p_manager_name: "Менаџер Марко" })).data).toBe(false);
    expect((await admin.rpc("venue_remove_event_organizer", { p_event_id: ev, p_id: id, p_manager_name: "Менаџер Марко" })).data).toBe(true);

    for (const action of ["couple_organizer_password_reset", "couple_organizer_removed"]) {
      const rows = await audit(ev, action);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actor_type: "staff", manager_name: "Менаџер Марко" });
    }
  });

  it("removing an organizer ends their sessions", async () => {
    const ev = await newEvent("0217-escalate");
    const { data: id } = await create(ev, `${RUN}-esc2`);
    const planted = await admin.from("couple_sessions").insert({ token: `${RUN}-esctok`, event_id: ev, organizer_id: id, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
    expect(planted.error).toBeNull();
    expect((await admin.from("couple_sessions").select("token").eq("token", `${RUN}-esctok`)).data).toHaveLength(1);
    await admin.from("event_co_organizers").delete().eq("id", id);
    expect((await admin.from("couple_sessions").select("token").eq("token", `${RUN}-esctok`)).data).toEqual([]);
  });

  it("an event deleted with organizers leaves no per-organizer audit row", async () => {
    const ev = await newEvent("0217-delete2");
    await create(ev, `${RUN}-dl2`);
    await admin.from("events").delete().eq("id", ev);
    expect(await audit(ev, "couple_organizer_removed")).toHaveLength(0);
  });
});
