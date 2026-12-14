import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";

// 0061 (A12) made a second login per side of the family; 0226 retired it: the
// client wants two equal organizers (0217/0220). A leftover access = 'side' row
// stays in the table but can no longer sign in, its sessions end and no new
// one can be made. (Full organizers are covered by 0217's tests.)

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const RUN = `co${Date.now().toString(36)}`;
const PASSWORD = "co-password-123";
let venueId: string;
let eventId: string;

beforeAll(async () => {
  const { data: venue } = await admin.from("venues").insert({ name: "0061 Venue" }).select("id").single();
  venueId = venue!.id;
  const { data: event } = await admin.from("events").insert({ venue_id: venueId, couple_names: "0061", event_date: "2027-05-01" }).select("id").single();
  eventId = event!.id;
  const { error } = await admin.rpc("create_event_credentials", { p_event_id: eventId, p_username: `${RUN}-main`, p_password: "main-password-123" });
  if (error) throw error;
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

/**
 * A leftover side-limited row, as old data would have it (the table keeps them;
 * none can be made any more, and access cannot be changed in place). Its hash is
 * copied from a full organizer made with PASSWORD, so a refusal proves the code,
 * not a wrong password.
 */
async function leftoverSideRow(event: string, username: string): Promise<string> {
  const { data: donor, error } = await admin.rpc("create_event_organizer", {
    p_event_id: event, p_full_name: "Донор", p_email: "donor@example.com", p_phone: "", p_party: "", p_username: `${username}-donor`, p_password: PASSWORD,
  });
  if (error) throw error;
  const { data: hash } = await admin.from("event_co_organizers").select("password_hash").eq("id", donor as string).single();
  await admin.from("event_co_organizers").delete().eq("id", donor as string);
  const { data: row, error: insertError } = await admin
    .from("event_co_organizers")
    .insert({ event_id: event, side: "bride", access: "side", username, password_hash: hash!.password_hash })
    .select("id")
    .single();
  if (insertError) throw insertError;
  return row!.id as string;
}

async function login(username: string, password: string) {
  const { data, error } = await admin.rpc("verify_couple_login", { p_username: username, p_password: password });
  if (error) throw error;
  return data[0];
}

describe("0226: side-limited co-organizers are retired", () => {
  it("no new one can be made, whatever the input", async () => {
    const { error } = await admin.rpc("create_co_organizer", { p_event_id: eventId, p_side: "bride", p_username: `${RUN}-new`, p_password: PASSWORD });
    expect(error?.message).toContain("Ко-организатори по страна повеќе не постојат");
    const { data } = await admin.from("event_co_organizers").select("id").eq("username", `${RUN}-new`);
    expect(data).toEqual([]);
  });

  it("a leftover side row cannot sign in, even with the right password, and is refused like an unknown username", async () => {
    await leftoverSideRow(eventId, `${RUN}-left`);
    expect(await login(`${RUN}-left`, PASSWORD)).toEqual({ event_id: null, organizer_id: null, side: null, error_code: "invalid" });
    expect(await login(`${RUN}-nobody`, PASSWORD)).toEqual({ event_id: null, organizer_id: null, side: null, error_code: "invalid" });
    // Refusing keeps no counters on the row.
    const { data: row } = await admin.from("event_co_organizers").select("failed_attempts, locked_until").eq("username", `${RUN}-left`).single();
    expect(row).toEqual({ failed_attempts: 0, locked_until: null });
    // The couple's own login is untouched.
    expect(await login(`${RUN}-main`, "main-password-123")).toEqual({ event_id: eventId, organizer_id: null, side: null, error_code: null });
  });

  it("a full organizer still signs in with no side", async () => {
    const { data: id, error } = await admin.rpc("create_event_organizer", {
      p_event_id: eventId, p_full_name: "Марија", p_email: "m@example.com", p_phone: "", p_party: "", p_username: `${RUN}-full`, p_password: PASSWORD,
    });
    expect(error).toBeNull();
    expect(await login(`${RUN}-full`, PASSWORD)).toEqual({ event_id: eventId, organizer_id: id, side: null, error_code: null });
    expect(await login(`${RUN}-full`, "wrong-password")).toMatchObject({ event_id: null, error_code: "invalid" });
  });

  it("keeps usernames unique across the couple's and organizers' logins", async () => {
    const { error } = await admin.rpc("create_event_organizer", {
      p_event_id: eventId, p_full_name: "Дупла", p_email: "d@example.com", p_phone: "", p_party: "", p_username: `${RUN}-main`, p_password: PASSWORD,
    });
    expect(error?.message).toContain("Корисничкото име е зафатено");
  });

  it("ends a co-organizer's sessions when they are removed", async () => {
    const { data: ev } = await admin.from("events").insert({ venue_id: venueId, couple_names: "0061d", event_date: "2027-05-04" }).select("id").single();
    const id = await leftoverSideRow(ev!.id, `${RUN}-gone`);
    const planted = await admin.from("couple_sessions").insert({ token: `${RUN}-tok`, event_id: ev!.id, organizer_id: id, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
    expect(planted.error).toBeNull();
    expect((await admin.from("couple_sessions").select("token").eq("token", `${RUN}-tok`)).data).toHaveLength(1);

    await admin.from("event_co_organizers").delete().eq("id", id);
    const { data: sessions } = await admin.from("couple_sessions").select("token").eq("token", `${RUN}-tok`);
    expect(sessions).toEqual([]);
  });

  it("removes leftover rows when the event's personal data is erased", async () => {
    const { data: ev } = await admin.from("events").insert({ venue_id: venueId, couple_names: "0061e", event_date: "2027-05-05" }).select("id").single();
    await leftoverSideRow(ev!.id, `${RUN}-erase`);

    await admin.from("events").update({ personal_data_erased_at: new Date().toISOString() }).eq("id", ev!.id);
    const { data } = await admin.from("event_co_organizers").select("id").eq("event_id", ev!.id);
    expect(data).toEqual([]);
  });

  it("is not reachable by the anon or authenticated roles", async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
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
        expect((await client.from("event_co_organizers").select("*")).error).not.toBeNull();
        expect((await client.rpc("verify_couple_login", { p_username: "x", p_password: "y" })).error).not.toBeNull();
        expect((await client.rpc("create_co_organizer", { p_event_id: eventId, p_side: "bride", p_username: "x", p_password: "long-enough-pw" })).error).not.toBeNull();
      }
    } finally {
      await admin.auth.admin.deleteUser(created.user!.id);
    }
  });
});
