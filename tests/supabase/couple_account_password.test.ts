import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { POST as login } from "@/app/api/couple/login/route";
import { POST as changePassword } from "@/app/api/couple/account/password/route";
import { getCoupleAccount } from "@/lib/couple/account";
import { hashSessionToken } from "@/lib/couple/session-hash";
import { validateAndRenewCoupleSession } from "@/lib/couple/session-verify";

// Group D 4b (0203): the couple changes their own password on "Сметка".
// change_couple_password checks the current one like a login (same lockout),
// ends every other session of that login and keeps the organizers' ones.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const RUN = `acct${Date.now().toString(36)}`;
const MAIN_PASSWORD = "main-password-123";
const CO_PASSWORD = "co-password-123";
let venueId: string;

beforeAll(async () => {
  const { data: venue } = await admin.from("venues").insert({ name: `${RUN} Venue` }).select("id").single();
  venueId = venue!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

/** A fresh event with a main login and a full organizer. */
async function newEvent(tag: string) {
  const { data: event } = await admin
    .from("events")
    .insert({ venue_id: venueId, couple_names: `${RUN} ${tag}`, event_date: "2027-05-01" })
    .select("id")
    .single();
  const eventId = event!.id as string;
  const username = `${RUN}-${tag}`;
  const made = await admin.rpc("create_event_credentials", { p_event_id: eventId, p_username: username, p_password: MAIN_PASSWORD });
  if (made.error) throw made.error;
  const co = await admin.rpc("create_event_organizer", {
    p_event_id: eventId, p_full_name: "Марија Петрова", p_email: "marija@example.com", p_phone: "", p_party: "", p_username: `${username}-co`, p_password: CO_PASSWORD,
  });
  if (co.error) throw co.error;
  return { eventId, username, coUsername: `${username}-co`, organizerId: co.data as string };
}

async function session(eventId: string, token: string, organizerId: string | null = null) {
  const { error } = await admin
    .from("couple_sessions")
    .insert({ token, event_id: eventId, organizer_id: organizerId, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
  if (error) throw error;
}

async function tokens(eventId: string): Promise<string[]> {
  const { data } = await admin.from("couple_sessions").select("token").eq("event_id", eventId);
  return data!.map((r) => r.token).sort();
}

function change(eventId: string, organizerId: string | null, current: string, next: string, keep: string | null) {
  return admin.rpc("change_couple_password", { p_event_id: eventId, p_organizer_id: organizerId, p_current: current, p_new: next, p_keep_session: keep });
}

async function loginRow(username: string, password: string) {
  const { data, error } = await admin.rpc("verify_couple_login", { p_username: username, p_password: password });
  if (error) throw error;
  return data[0];
}

async function auditActions(eventId: string) {
  const { data } = await admin.from("audit_log").select("action, actor_type, target_id, details").eq("event_id", eventId).order("id");
  return data!;
}

describe("0203: change_couple_password", () => {
  it("changes the main password, keeps this session, ends the login's other sessions and leaves the organizer signed in", async () => {
    const e = await newEvent("ok");
    await session(e.eventId, `${RUN}-ok-here`);
    await session(e.eventId, `${RUN}-ok-phone`);
    await session(e.eventId, `${RUN}-ok-co`, e.organizerId);

    const { data, error } = await change(e.eventId, null, MAIN_PASSWORD, "brand-new-password", `${RUN}-ok-here`);
    expect(error).toBeNull();
    expect(data).toBeNull();

    expect(await tokens(e.eventId)).toEqual([`${RUN}-ok-co`, `${RUN}-ok-here`].sort());
    expect(await loginRow(e.username, "brand-new-password")).toMatchObject({ event_id: e.eventId, error_code: null });
    expect(await loginRow(e.username, MAIN_PASSWORD)).toMatchObject({ event_id: null, error_code: "invalid" });
    // The organizer's own password is a separate login.
    expect(await loginRow(e.coUsername, CO_PASSWORD)).toMatchObject({ event_id: e.eventId, organizer_id: e.organizerId });

    const { data: cred } = await admin.from("event_credentials").select("password_hash").eq("event_id", e.eventId).single();
    expect(cred!.password_hash).toMatch(/^\$2[aby]\$10\$/);
  });

  it("audits the change as the couple's own, without secrets, and not as the venue's regenerate", async () => {
    const e = await newEvent("audit");
    await session(e.eventId, `${RUN}-audit-here`);
    await session(e.eventId, `${RUN}-audit-other`);
    await change(e.eventId, null, MAIN_PASSWORD, "brand-new-password", `${RUN}-audit-here`);

    const rows = await auditActions(e.eventId);
    expect(rows.map((r) => r.action)).toEqual(["couple_credentials_created", "couple_organizer_added", "couple_password_changed"]);
    expect(rows[2]).toEqual({
      action: "couple_password_changed",
      actor_type: "couple",
      target_id: e.eventId,
      details: { login: "couple", other_sessions_ended: 1 },
    });
    expect(JSON.stringify(rows)).not.toContain("brand-new-password");
  });

  it("refuses a wrong current password and counts it towards the login's lockout", async () => {
    const e = await newEvent("wrong");
    await session(e.eventId, `${RUN}-wrong-here`);
    await session(e.eventId, `${RUN}-wrong-other`);

    expect((await change(e.eventId, null, "not-the-password", "brand-new-password", `${RUN}-wrong-here`)).data).toBe("invalid");
    const { data: cred } = await admin.from("event_credentials").select("failed_attempts").eq("event_id", e.eventId).single();
    expect(cred!.failed_attempts).toBe(1);
    // Nothing changed: the old password still works and nobody was signed out.
    expect(await tokens(e.eventId)).toHaveLength(2);
    expect(await loginRow(e.username, MAIN_PASSWORD)).toMatchObject({ event_id: e.eventId });
    expect((await auditActions(e.eventId)).map((r) => r.action)).not.toContain("couple_password_changed");
  });

  it("locks after 5 wrong current passwords: then even the right one is refused, and so is the login", async () => {
    const e = await newEvent("lock");
    for (let i = 0; i < 5; i++) expect((await change(e.eventId, null, "not-the-password", "brand-new-password", null)).data).toBe("invalid");
    expect((await change(e.eventId, null, MAIN_PASSWORD, "brand-new-password", null)).data).toBe("locked");
    expect(await loginRow(e.username, MAIN_PASSWORD)).toMatchObject({ event_id: null, error_code: "locked" });
    // Still the old password once the lock is lifted.
    await admin.from("event_credentials").update({ failed_attempts: 0, locked_until: null }).eq("event_id", e.eventId);
    expect(await loginRow(e.username, MAIN_PASSWORD)).toMatchObject({ event_id: e.eventId });
  });

  it("refuses a new password under 10 characters before checking anything", async () => {
    const e = await newEvent("short");
    const { error } = await change(e.eventId, null, MAIN_PASSWORD, "short", null);
    expect(error?.message).toContain("најмалку 10 знаци");
    const { data: cred } = await admin.from("event_credentials").select("failed_attempts").eq("event_id", e.eventId).single();
    expect(cred!.failed_attempts).toBe(0);
  });

  it("lets an organizer change only their own password, ending only their own other sessions", async () => {
    const e = await newEvent("co");
    await session(e.eventId, `${RUN}-co-main`);
    await session(e.eventId, `${RUN}-co-here`, e.organizerId);
    await session(e.eventId, `${RUN}-co-tablet`, e.organizerId);

    // The couple's password does not open the co-organizer's change.
    expect((await change(e.eventId, e.organizerId, MAIN_PASSWORD, "co-new-password-1", `${RUN}-co-here`)).data).toBe("invalid");
    expect((await change(e.eventId, e.organizerId, CO_PASSWORD, "co-new-password-1", `${RUN}-co-here`)).data).toBeNull();

    expect(await tokens(e.eventId)).toEqual([`${RUN}-co-here`, `${RUN}-co-main`].sort());
    expect(await loginRow(e.coUsername, "co-new-password-1")).toMatchObject({ organizer_id: e.organizerId, error_code: null });
    expect(await loginRow(e.username, MAIN_PASSWORD)).toMatchObject({ event_id: e.eventId, organizer_id: null });
    const last = (await auditActions(e.eventId)).at(-1)!;
    expect(last).toMatchObject({ action: "couple_password_changed", actor_type: "couple", target_id: e.organizerId, details: { login: "co_organizer", other_sessions_ended: 1 } });
  });

  it("answers invalid for an organizer of another event or an event without a login", async () => {
    const a = await newEvent("mixa");
    const b = await newEvent("mixb");
    expect((await change(a.eventId, b.organizerId, CO_PASSWORD, "brand-new-password", null)).data).toBe("invalid");
    const { data: bare } = await admin.from("events").insert({ venue_id: venueId, couple_names: `${RUN} bare`, event_date: "2027-05-02" }).select("id").single();
    expect((await change(bare!.id, null, MAIN_PASSWORD, "brand-new-password", null)).data).toBe("invalid");
  });

  it("the venue's new password still overrides: it works after the couple's change, ends the shared login's sessions and is audited as regenerated", async () => {
    const e = await newEvent("venue");
    await session(e.eventId, `${RUN}-venue-here`);
    await change(e.eventId, null, MAIN_PASSWORD, "brand-new-password", `${RUN}-venue-here`);

    const { error } = await admin.rpc("regenerate_event_password", { p_event_id: e.eventId, p_password: "venue-issued-pass-1", p_manager_name: "Тест Менаџер" });
    expect(error).toBeNull();
    expect(await tokens(e.eventId)).toEqual([]);
    expect(await loginRow(e.username, "venue-issued-pass-1")).toMatchObject({ event_id: e.eventId, error_code: null });
    expect(await loginRow(e.username, "brand-new-password")).toMatchObject({ event_id: null });
    const { data: regen } = await admin.from("audit_log").select("manager_name").eq("event_id", e.eventId).eq("action", "couple_password_regenerated");
    expect(regen).toEqual([{ manager_name: "Тест Менаџер" }]);
  });

  it("is not callable by the anon role", async () => {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const e = await newEvent("anon");
    const { error } = await anon.rpc("change_couple_password", { p_event_id: e.eventId, p_organizer_id: null, p_current: MAIN_PASSWORD, p_new: "brand-new-password", p_keep_session: null });
    expect(error).not.toBeNull();
    expect(await loginRow(e.username, MAIN_PASSWORD)).toMatchObject({ event_id: e.eventId });
  });
});

describe("POST /api/couple/account/password", () => {
  async function signIn(username: string, password: string): Promise<string> {
    const res = await login(
      new NextRequest("http://localhost:3000/api/couple/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
        body: JSON.stringify({ username, password }),
      }),
    );
    expect(res.status).toBe(200);
    return res.cookies.get("couple_session")!.value;
  }

  // What proxy.ts forwards for a valid session: the event id (and the phase).
  function req(eventId: string, cookie: string | null, body: unknown, phase?: string) {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-couple-event-id": eventId,
      "x-real-ip": `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
    };
    if (cookie) headers.cookie = `couple_session=${cookie}`;
    if (phase) headers["x-couple-access-phase"] = phase;
    return new NextRequest("http://localhost:3000/api/couple/account/password", { method: "POST", headers, body: JSON.stringify(body) });
  }
  const ctx = { params: Promise.resolve({}) };

  it("changes the password, keeps this device signed in and signs the other devices out", async () => {
    const e = await newEvent("route");
    const here = await signIn(e.username, MAIN_PASSWORD);
    const phone = await signIn(e.username, MAIN_PASSWORD);
    const co = await signIn(e.coUsername, CO_PASSWORD);

    expect(await getCoupleAccount(e.eventId, here)).toEqual({ username: e.username, access: "main" });
    expect(await getCoupleAccount(e.eventId, co)).toEqual({
      username: e.coUsername, access: "full", organizerId: e.organizerId, fullName: "Марија Петрова", email: "marija@example.com", phone: null,
    });

    const res = await changePassword(req(e.eventId, here, { current_password: MAIN_PASSWORD, new_password: "brand-new-password" }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    expect(await validateAndRenewCoupleSession(here)).not.toBeNull();
    expect(await validateAndRenewCoupleSession(phone)).toBeNull();
    expect(await validateAndRenewCoupleSession(co)).not.toBeNull();
    expect(await tokens(e.eventId)).toEqual([await hashSessionToken(here), await hashSessionToken(co)].sort());
    await signIn(e.username, "brand-new-password");
  });

  it("answers a wrong current password, a too-short new one and a missing field with their own messages", async () => {
    const e = await newEvent("routebad");
    const here = await signIn(e.username, MAIN_PASSWORD);

    const wrong = await changePassword(req(e.eventId, here, { current_password: "not-the-password", new_password: "brand-new-password" }), ctx);
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "Тековната лозинка не е точна." });

    const short = await changePassword(req(e.eventId, here, { current_password: MAIN_PASSWORD, new_password: "short" }), ctx);
    expect(short.status).toBe(400);
    expect(await short.json()).toEqual({ error: "Лозинката мора да има најмалку 10 знаци." });

    const missing = await changePassword(req(e.eventId, here, { new_password: "brand-new-password" }), ctx);
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "Внесете ја тековната лозинка." });

    await signIn(e.username, MAIN_PASSWORD);
  });

  it("says so once the login is locked", async () => {
    const e = await newEvent("routelock");
    const here = await signIn(e.username, MAIN_PASSWORD);
    for (let i = 0; i < 5; i++) await changePassword(req(e.eventId, here, { current_password: "not-the-password", new_password: "brand-new-password" }), ctx);
    const res = await changePassword(req(e.eventId, here, { current_password: MAIN_PASSWORD, new_password: "brand-new-password" }), ctx);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Премногу неуспешни обиди. Обидете се повторно за 15 минути." });
  });

  it("an organizer changes their own password; the couple's stays", async () => {
    const e = await newEvent("routeco");
    const main = await signIn(e.username, MAIN_PASSWORD);
    const co = await signIn(e.coUsername, CO_PASSWORD);
    const coTablet = await signIn(e.coUsername, CO_PASSWORD);

    const withMain = await changePassword(req(e.eventId, co, { current_password: MAIN_PASSWORD, new_password: "co-new-password-1" }), ctx);
    expect(withMain.status).toBe(400);
    const res = await changePassword(req(e.eventId, co, { current_password: CO_PASSWORD, new_password: "co-new-password-1" }), ctx);
    expect(res.status).toBe(200);

    expect(await validateAndRenewCoupleSession(main)).not.toBeNull();
    expect(await validateAndRenewCoupleSession(co)).not.toBeNull();
    expect(await validateAndRenewCoupleSession(coTablet)).toBeNull();
    await signIn(e.username, MAIN_PASSWORD);
    await signIn(e.coUsername, "co-new-password-1");
  });

  it("refuses a request without a session cookie, or with another event's cookie", async () => {
    const a = await newEvent("routea");
    const b = await newEvent("routeb");
    const cookieB = await signIn(b.username, MAIN_PASSWORD);
    const body = { current_password: MAIN_PASSWORD, new_password: "brand-new-password" };
    expect((await changePassword(req(a.eventId, null, body), ctx)).status).toBe(401);
    expect((await changePassword(req(a.eventId, cookieB, body), ctx)).status).toBe(401);
    await signIn(a.username, MAIN_PASSWORD);
  });

  it("works in the read-only period after the event", async () => {
    const e = await newEvent("routeafter");
    const here = await signIn(e.username, MAIN_PASSWORD);
    const res = await changePassword(req(e.eventId, here, { current_password: MAIN_PASSWORD, new_password: "brand-new-password" }, "memories"), ctx);
    expect(res.status).toBe(200);
  });

  it("is rate limited per event and IP", async () => {
    const e = await newEvent("routelimit");
    const here = await signIn(e.username, MAIN_PASSWORD);
    const ip = `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    const hit = () => {
      const r = req(e.eventId, here, { current_password: MAIN_PASSWORD, new_password: "short" });
      r.headers.set("x-real-ip", ip);
      return changePassword(r, ctx);
    };
    // A too-short new password fails validation before the limiter is asked, so use a valid body.
    const valid = () => {
      const r = req(e.eventId, here, { current_password: "not-the-password", new_password: "brand-new-password" });
      r.headers.set("x-real-ip", ip);
      return changePassword(r, ctx);
    };
    expect((await hit()).status).toBe(400);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await valid()).status);
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.slice(0, 10)).not.toContain(503);
  });
});
