import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { eventActionCore, eventSchemas } from "@/lib/admin/event-actions-core";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const ctx = { adminUserId: "00000000-0000-4000-8000-00000000ad01", requestId: "req-admin" };
let venueId: string;
let eventId: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Event Action Venue" }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "EA & Test", event_date: "2028-08-01" }).select("id").single()).data!.id;
  await admin.rpc("create_event_credentials", { p_event_id: eventId, p_username: `ea-${Date.now()}`, p_password: "long-enough-55" });
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("admin event actions", () => {
  it("updates date, times and status, and audits venueId+eventId", async () => {
    const r = await eventActionCore.update({ eventId, date: "2028-08-02", startTime: "18:00", endTime: "01:00", status: "confirmed" }, ctx);
    expect((await admin.from("events").select("event_date, start_time, end_time, status").eq("id", eventId).single()).data).toEqual({
      event_date: "2028-08-02",
      start_time: "18:00:00",
      end_time: "01:00:00",
      status: "confirmed",
    });
    expect(r.audit).toMatchObject({ action: "admin_event_updated", eventId, venueId });
  });

  it("refuses to update an event that doesn't exist", async () => {
    const missingId = "22222222-3333-4000-8000-444444444444";
    await expect(
      eventActionCore.update({ eventId: missingId, date: "2028-08-02", startTime: null, endTime: null, status: "confirmed" }, ctx)
    ).rejects.toThrow("Настанот не постои.");
  });

  it("grants an extra benefit to one event and audits ids only (no free text)", async () => {
    const r = await eventActionCore.saveOverride({ eventId, featureKey: "seating", enabled: true, limitOverride: false, limitValue: null, note: "договор 12.10" }, ctx);
    expect(r.audit).toMatchObject({ action: "admin_event_override_saved", eventId, venueId, details: { feature: "seating", enabled: true, limit_override: false, limit: null } });
    expect((await admin.rpc("event_has_feature", { p_event_id: eventId, p_key: "seating" })).data).toBe(true);
  });

  it("clears an override when enabled is null and there is no limit override", async () => {
    await eventActionCore.saveOverride({ eventId, featureKey: "seating", enabled: null, limitOverride: false, limitValue: null, note: null }, ctx);
    expect((await admin.from("event_feature_overrides").select("*").eq("event_id", eventId).eq("feature_key", "seating")).data).toEqual([]);
  });

  it("clamps a limit override on a switch feature server-side", async () => {
    const r = await eventActionCore.saveOverride({ eventId, featureKey: "seating", enabled: true, limitOverride: true, limitValue: 999, note: null }, ctx);
    expect(r.audit).toMatchObject({ details: { limit_override: false, limit: null } });
    const { data } = await admin.from("event_feature_overrides").select("limit_override, limit_value").eq("event_id", eventId).eq("feature_key", "seating").single();
    expect(data).toEqual({ limit_override: false, limit_value: null });
    await admin.from("event_feature_overrides").delete().eq("event_id", eventId).eq("feature_key", "seating");
  });

  it("refuses venue-scope features on an event", async () => {
    await expect(
      eventActionCore.saveOverride({ eventId, featureKey: "reservations" as never, enabled: true, limitOverride: false, limitValue: null, note: null }, ctx)
    ).rejects.toThrow();
  });

  it("refuses to save an override for an event that doesn't exist", async () => {
    const missingId = "22222222-3333-4000-8000-444444444444";
    await expect(
      eventActionCore.saveOverride({ eventId: missingId, featureKey: "seating", enabled: true, limitOverride: false, limitValue: null, note: null }, ctx)
    ).rejects.toThrow("Настанот не постои.");
  });

  it("unlocks the couple login after failed attempts", async () => {
    await admin.from("event_credentials").update({ failed_attempts: 4, locked_until: new Date(Date.now() + 60_000).toISOString() }).eq("event_id", eventId);
    const r = await eventActionCore.unlockCouple({ eventId }, ctx);
    expect(r.audit).toMatchObject({ action: "admin_couple_login_unlocked", eventId, venueId });
    const { data } = await admin.from("event_credentials").select("failed_attempts, locked_until").eq("event_id", eventId).single();
    expect(data).toEqual({ failed_attempts: 0, locked_until: null });
  });

  it("regenerates the couple password (>=10 chars), ends couple sessions, and never audits the password", async () => {
    const before = (await admin.from("event_credentials").select("password_hash").eq("event_id", eventId).single()).data!.password_hash;
    // Sits in for a live couple session: regenerate_event_password (0045) must delete it.
    await admin.from("couple_sessions").insert({ event_id: eventId, token: `tok-${Date.now()}`, expires_at: new Date(Date.now() + 60_000).toISOString() });

    const r = await eventActionCore.regenerateCouplePassword({ eventId }, ctx);
    expect(r.data.password.length).toBeGreaterThanOrEqual(10);
    expect(r.audit).toMatchObject({ action: "admin_couple_password_regenerated", eventId, venueId });
    expect(JSON.stringify(r.audit)).not.toContain(r.data.password);

    const after = (await admin.from("event_credentials").select("password_hash").eq("event_id", eventId).single()).data!.password_hash;
    expect(after).not.toBe(before);
    expect((await admin.from("couple_sessions").select("*").eq("event_id", eventId)).data).toEqual([]);
  });

  it("resets an organizer's own password, and says why the switched-off shared login can't be reset (T1.5)", async () => {
    const username = `ea-org-${Date.now()}`;
    const { data: orgId, error } = await admin.rpc("create_event_organizer", {
      p_event_id: eventId, p_full_name: "Кума", p_email: "kuma@example.mk", p_phone: "", p_party: "", p_username: username, p_password: "long-enough-55", p_manager_name: null,
    });
    expect(error).toBeNull();
    const r = await eventActionCore.resetOrganizerPassword({ eventId, organizerId: orgId }, ctx);
    expect(r.audit).toMatchObject({ action: "admin_organizer_password_reset", eventId, venueId, targetId: orgId });
    expect(JSON.stringify(r.audit)).not.toContain(r.data.password);
    const login = async (password: string) => (await admin.rpc("verify_couple_login", { p_username: username, p_password: password })).data[0];
    expect(await login("long-enough-55")).toMatchObject({ error_code: "invalid" });
    expect(await login(r.data.password)).toMatchObject({ event_id: eventId, organizer_id: orgId, error_code: null });
    await expect(eventActionCore.resetOrganizerPassword({ eventId, organizerId: "22222222-3333-4000-8000-444444444444" }, ctx)).rejects.toThrow("Организаторот не постои.");

    await admin.rpc("venue_set_shared_login_retired", { p_event_id: eventId, p_retired: true, p_manager_name: null });
    const refused = await eventActionCore.regenerateCouplePassword({ eventId }, ctx).catch((e) => e);
    expect(refused.message).toBe("Заедничката најава е исклучена. Ресетирајте ја лозинката на организаторот.");
    expect("code" in refused).toBe(false);
    await admin.rpc("venue_set_shared_login_retired", { p_event_id: eventId, p_retired: false, p_manager_name: null });
  });

  it("refuses the login tools once the personal data is erased (T1.5)", async () => {
    const { data } = await admin.from("events").insert({ venue_id: venueId, couple_names: "Избришан", event_date: "2020-08-01", personal_data_erased_at: "2021-03-01T00:00:00Z" }).select("id").single();
    await expect(eventActionCore.unlockCouple({ eventId: data!.id }, ctx)).rejects.toThrow("Личните податоци на овој настан се избришани.");
    await expect(eventActionCore.regenerateCouplePassword({ eventId: data!.id }, ctx)).rejects.toThrow("Личните податоци на овој настан се избришани.");
  });

  it("a date or hour that does not exist is refused before the database (T1.5)", () => {
    const base = { eventId, date: "2028-08-02", startTime: "18:00", endTime: "01:00", status: "confirmed" };
    expect(eventSchemas.update.safeParse(base).success).toBe(true);
    expect(eventSchemas.update.safeParse({ ...base, date: "2026-02-30" }).success).toBe(false);
    expect(eventSchemas.update.safeParse({ ...base, startTime: "25:00" }).success).toBe(false);
  });

  it("refuses couple-access actions for an event that doesn't exist", async () => {
    const missingId = "22222222-3333-4000-8000-444444444444";
    await expect(eventActionCore.unlockCouple({ eventId: missingId }, ctx)).rejects.toThrow("Настанот не постои.");
    await expect(eventActionCore.regenerateCouplePassword({ eventId: missingId }, ctx)).rejects.toThrow("Настанот не постои.");
  });

  it("extends the couple's access end (0170), audits old/new dates, and can remove the extension", async () => {
    // event_date is 2028-08-02 after the update test above: default end 2029-02-02.
    const r = await eventActionCore.extendCoupleAccess({ eventId, until: "2029-05-02" }, ctx);
    expect(r.data).toEqual({ accessEnd: "2029-05-02" });
    expect(r.audit).toMatchObject({ action: "couple_access_extended", eventId, venueId, details: { old_end: "2029-02-02", new_end: "2029-05-02" } });
    expect((await admin.rpc("event_access_end", { p_event_id: eventId })).data).toBe("2029-05-02");

    const cleared = await eventActionCore.extendCoupleAccess({ eventId, until: null }, ctx);
    expect(cleared.audit).toMatchObject({ details: { old_end: "2029-05-02", new_end: "2029-02-02" } });
    expect((await admin.from("events").select("couple_access_extended_until").eq("id", eventId).single()).data).toEqual({ couple_access_extended_until: null });
  });

  it("refuses an access end in the past, and for a missing event", async () => {
    await expect(eventActionCore.extendCoupleAccess({ eventId, until: "2020-01-01" }, ctx)).rejects.toThrow("Датумот не може да биде во минатото.");
    await expect(eventActionCore.extendCoupleAccess({ eventId: "22222222-3333-4000-8000-444444444444", until: null }, ctx)).rejects.toThrow("Настанот не постои.");
  });

  it("refuses an access end before the event day, and a day that doesn't exist; accepts the event day itself", async () => {
    // event_date is 2028-08-02 (see above).
    await expect(eventActionCore.extendCoupleAccess({ eventId, until: "2028-08-01" }, ctx)).rejects.toThrow("Датумот не може да биде пред датумот на настанот.");
    await expect(eventActionCore.extendCoupleAccess({ eventId, until: "2029-02-31" }, ctx)).rejects.toThrow("Неважечки датум: таков ден не постои во календарот.");
    const parse = (until: string | null) => eventSchemas.extendAccess.safeParse({ eventId, until });
    expect(parse("2029-02-31").error?.issues[0].message).toBe("Неважечки датум: таков ден не постои во календарот.");
    expect(parse("2029-13-01").success).toBe(false);
    expect(parse("2028-02-29").success).toBe(true);
    expect(parse(null).success).toBe(true);
    expect((await eventActionCore.extendCoupleAccess({ eventId, until: "2028-08-02" }, ctx)).data).toEqual({ accessEnd: "2028-08-02" });
    await eventActionCore.extendCoupleAccess({ eventId, until: null }, ctx);
  });
});
