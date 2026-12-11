import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { checkCoupleSession } from "@/lib/couple/session-verify";
import { hashSessionToken } from "@/lib/couple/session-hash";

// 0228 and the session check: fixes from the independent review of the organizers work.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const RUN = `rv${Date.now().toString(36)}`;
const PW = "organizer-pass-123";
let venueId: string;

async function newEvent(name: string) {
  return (await admin.from("events").insert({ venue_id: venueId, couple_names: name, event_date: "2030-03-01" }).select("id").single()).data!.id as string;
}
const addOrganizer = (event: string, username: string) =>
  admin.rpc("create_event_organizer", { p_event_id: event, p_full_name: "Ана", p_email: "ana@example.com", p_phone: "", p_party: "", p_username: username, p_password: PW, p_manager_name: null });
async function openSession(event: string, organizerId: string | null, token: string) {
  const { error } = await admin.from("couple_sessions").insert({ token: await hashSessionToken(token), event_id: event, organizer_id: organizerId, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
  expect(error).toBeNull();
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "0228 Venue" }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("0228 and the session check", () => {
  it("refuses a session of the retired shared login even when it was opened just before the retirement", async () => {
    const ev = await newEvent("0228-session");
    await admin.rpc("create_event_credentials", { p_event_id: ev, p_username: `${RUN}-sh`, p_password: "shared-password-1" });
    const { data: orgId } = await addOrganizer(ev, `${RUN}-o1`);
    await openSession(ev, null, `${RUN}-tok-shared`);
    await openSession(ev, orgId as string, `${RUN}-tok-org`);
    expect(await checkCoupleSession(`${RUN}-tok-shared`)).toMatchObject({ session: { eventId: ev, organizerId: null } });
    // The race: the session row is inserted AFTER the retirement deleted the old ones.
    await admin.rpc("venue_set_shared_login_retired", { p_event_id: ev, p_retired: true, p_manager_name: "М" });
    await openSession(ev, null, `${RUN}-tok-late`);
    expect(await checkCoupleSession(`${RUN}-tok-late`)).toBeNull();
    expect(await checkCoupleSession(`${RUN}-tok-org`)).toMatchObject({ session: { eventId: ev, organizerId: orgId } });
    // Brought back by the venue: the shared login's sessions work again.
    await admin.rpc("venue_set_shared_login_retired", { p_event_id: ev, p_retired: false, p_manager_name: "М" });
    expect(await checkCoupleSession(`${RUN}-tok-late`)).toMatchObject({ session: { eventId: ev, organizerId: null } });
  });

  it("refuses a session that belongs to a leftover side-limited co-organizer row", async () => {
    const ev = await newEvent("0228-side");
    const { data: row } = await addOrganizer(ev, `${RUN}-tmp`);
    const { data: hash } = await admin.from("event_co_organizers").select("password_hash").eq("id", row).single();
    // A leftover 'side' row, as 0061 could make before 0226 (inserted directly: access cannot be changed in place).
    const { data: side } = await admin.from("event_co_organizers").insert({ event_id: ev, side: "bride", access: "side", username: `${RUN}-sd`, password_hash: hash!.password_hash }).select("id").single();
    await openSession(ev, side!.id, `${RUN}-tok-side`);
    expect(await checkCoupleSession(`${RUN}-tok-side`)).toBeNull();
  });

  it("refuses to regenerate a retired shared login's password", async () => {
    const ev = await newEvent("0228-regen");
    await admin.rpc("create_event_credentials", { p_event_id: ev, p_username: `${RUN}-rg`, p_password: "shared-password-1" });
    await addOrganizer(ev, `${RUN}-rg-o`);
    await admin.rpc("venue_set_shared_login_retired", { p_event_id: ev, p_retired: true, p_manager_name: "М" });
    expect((await admin.rpc("regenerate_event_password", { p_event_id: ev, p_password: "brand-new-shared-1", p_manager_name: "М" })).error?.message).toContain("исклучена");
  });

  it("the venue cannot remove the last organizer while the shared login is retired", async () => {
    const ev = await newEvent("0228-last");
    await admin.rpc("create_event_credentials", { p_event_id: ev, p_username: `${RUN}-ls`, p_password: "shared-password-1" });
    const { data: a } = await addOrganizer(ev, `${RUN}-ls-a`);
    const { data: b } = await addOrganizer(ev, `${RUN}-ls-b`);
    await admin.rpc("venue_set_shared_login_retired", { p_event_id: ev, p_retired: true, p_manager_name: "М" });
    expect((await admin.rpc("venue_remove_event_organizer", { p_event_id: ev, p_id: a, p_manager_name: "М" })).data).toBe(true);
    expect((await admin.rpc("venue_remove_event_organizer", { p_event_id: ev, p_id: b, p_manager_name: "М" })).error?.message).toContain("последниот организатор");
    expect((await admin.from("event_co_organizers").select("id").eq("id", b)).data).toHaveLength(1);
    // With the shared login back, the last one can go.
    await admin.rpc("venue_set_shared_login_retired", { p_event_id: ev, p_retired: false, p_manager_name: "М" });
    expect((await admin.rpc("venue_remove_event_organizer", { p_event_id: ev, p_id: b, p_manager_name: "М" })).data).toBe(true);
  });

  it("erasing an event's personal data writes no per-organizer 'removed' audit row, and no organizer can be added afterwards", async () => {
    const ev = await newEvent("0228-erase");
    await addOrganizer(ev, `${RUN}-er`);
    await admin.from("events").update({ personal_data_erased_at: new Date().toISOString() }).eq("id", ev);
    expect((await admin.from("event_co_organizers").select("id").eq("event_id", ev)).data).toEqual([]);
    expect((await admin.from("audit_log").select("id").eq("event_id", ev).eq("action", "couple_organizer_removed")).data).toEqual([]);
    expect((await addOrganizer(ev, `${RUN}-er2`)).error?.message).toContain("избришани");
  });

  it("a change of the role label is audited as a profile change (field name only)", async () => {
    const ev = await newEvent("0228-party");
    const { data: id } = await addOrganizer(ev, `${RUN}-pt`);
    await admin.from("event_co_organizers").update({ party: "bride" }).eq("id", id);
    const { data } = await admin.from("audit_log").select("details").eq("event_id", ev).eq("action", "couple_organizer_profile_updated");
    expect(data).toEqual([{ details: { fields: ["party"] } }]);
  });
});
