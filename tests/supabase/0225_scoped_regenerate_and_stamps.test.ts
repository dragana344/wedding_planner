import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";

// 0225: regenerating the shared password ends only the shared login's sessions;
// the version stamps that back the "someone else changed this" check.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const RUN = `sc${Date.now().toString(36)}`;
let venueId: string;
let eventId: string;
const future = () => new Date(Date.now() + 86_400_000).toISOString();

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "0225 Venue" }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "0225", event_date: "2027-09-01" }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("0225", () => {
  it("regenerating the shared password signs out the shared login only; organizers keep their sessions", async () => {
    await admin.rpc("create_event_credentials", { p_event_id: eventId, p_username: `${RUN}-shared`, p_password: "shared-password-1" });
    const { data: orgId } = await admin.rpc("create_event_organizer", {
      p_event_id: eventId, p_full_name: "Ана", p_email: "ana@example.com", p_phone: "", p_party: "", p_username: `${RUN}-org`, p_password: "organizer-pass-123", p_manager_name: null,
    });
    await admin.from("couple_sessions").insert([
      { token: `${RUN}-s1`, event_id: eventId, organizer_id: null, expires_at: future() },
      { token: `${RUN}-s2`, event_id: eventId, organizer_id: orgId, expires_at: future() },
    ]);
    expect((await admin.rpc("regenerate_event_password", { p_event_id: eventId, p_password: "brand-new-shared-1", p_manager_name: "Менаџер" })).error).toBeNull();
    const { data } = await admin.from("couple_sessions").select("token").eq("event_id", eventId);
    expect(data!.map((r) => r.token)).toEqual([`${RUN}-s2`]);
    const { data: login } = await admin.rpc("verify_couple_login", { p_username: `${RUN}-shared`, p_password: "brand-new-shared-1" });
    expect(login![0].event_id).toBe(eventId);
  });

  it("a checklist item's stamp moves on an edit but not when it is ticked done", async () => {
    const { data: item } = await admin.from("event_checklist_items").insert({ event_id: eventId, title: "Торта" }).select("id, updated_at").single();
    await wait(15);
    await admin.from("event_checklist_items").update({ is_done: true }).eq("id", item!.id);
    expect((await admin.from("event_checklist_items").select("updated_at").eq("id", item!.id).single()).data!.updated_at).toBe(item!.updated_at);
    await admin.from("event_checklist_items").update({ title: "Голема торта" }).eq("id", item!.id);
    expect((await admin.from("event_checklist_items").select("updated_at").eq("id", item!.id).single()).data!.updated_at).not.toBe(item!.updated_at);

    const { data: sub } = await admin.from("event_checklist_subtasks").insert({ checklist_item_id: item!.id, title: "Нарачај" }).select("id, updated_at").single();
    await wait(15);
    await admin.from("event_checklist_subtasks").update({ is_done: true }).eq("id", sub!.id);
    expect((await admin.from("event_checklist_subtasks").select("updated_at").eq("id", sub!.id).single()).data!.updated_at).toBe(sub!.updated_at);
    await admin.from("event_checklist_subtasks").update({ title: "Нарачај денес" }).eq("id", sub!.id);
    expect((await admin.from("event_checklist_subtasks").select("updated_at").eq("id", sub!.id).single()).data!.updated_at).not.toBe(sub!.updated_at);
  });

  it("the event's contact stamp and guest-count stamp move independently, and only on a real change", async () => {
    const read = async () => (await admin.from("events").select("contact_updated_at, guest_count_updated_at").eq("id", eventId).single()).data!;
    const before = await read();
    await wait(15);
    await admin.from("events").update({ contact_phone: "070 000 111" }).eq("id", eventId);
    const afterContact = await read();
    expect(afterContact.contact_updated_at).not.toBe(before.contact_updated_at);
    expect(afterContact.guest_count_updated_at).toBe(before.guest_count_updated_at);
    await wait(15);
    await admin.from("events").update({ guest_count_estimate: 123 }).eq("id", eventId);
    const afterCount = await read();
    expect(afterCount.guest_count_updated_at).not.toBe(afterContact.guest_count_updated_at);
    expect(afterCount.contact_updated_at).toBe(afterContact.contact_updated_at);
    await admin.from("events").update({ contact_phone: "070 000 111" }).eq("id", eventId); // same value: no change
    expect((await read()).contact_updated_at).toBe(afterContact.contact_updated_at);
  });

  it("a payment's and a location's stamps move on an edit", async () => {
    const { data: loc } = await admin.from("event_locations").insert({ event_id: eventId, label: "Црква" }).select("id, updated_at").single();
    await wait(15);
    await admin.from("event_locations").update({ label: "Црква Св. Софија" }).eq("id", loc!.id);
    expect((await admin.from("event_locations").select("updated_at").eq("id", loc!.id).single()).data!.updated_at).not.toBe(loc!.updated_at);

    const { data: item, error: itemError } = await admin.from("event_budget_items").insert({ event_id: eventId, category: "other", name: "0225 ставка" }).select("id").single();
    expect(itemError).toBeNull();
    const { data: pay, error: payError } = await admin.from("event_budget_payments").insert({ item_id: item!.id, event_id: eventId, amount: 100 }).select("id, updated_at").single();
    expect(payError).toBeNull();
    await wait(15);
    expect((await admin.from("event_budget_payments").update({ amount: 150 }).eq("id", pay!.id)).error).toBeNull();
    const { data: after } = await admin.from("event_budget_payments").select("amount, updated_at").eq("id", pay!.id).single();
    expect(after!.amount).toBe(150);
    expect(after!.updated_at).not.toBe(pay!.updated_at);
  });
});
