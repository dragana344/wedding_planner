// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { PATCH as patchGuestCount } from "@/app/api/couple/guest-count/route";
import { PATCH as patchContact } from "@/app/api/couple/contact-info/route";
import { POST as login } from "@/app/api/couple/login/route";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const username = `change-writes-${stamp}`;
const password = "Change-writes-pass-1";
let venueId: string;
let eventId: string;

function patch(url: string, body: unknown, organizerId?: string) {
  return new NextRequest(`http://localhost${url}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-couple-event-id": eventId, ...(organizerId ? { "x-couple-organizer-id": organizerId } : {}) },
    body: JSON.stringify(body),
  });
}

const ORGANIZER_NAME = "Марија Петрова";
let organizerRowId: string | null = null;
/** A full organizer of the event (0217), made on first use. */
async function organizer(): Promise<string> {
  if (!organizerRowId) {
    const { data, error } = await admin.rpc("create_event_organizer", {
      p_event_id: eventId, p_full_name: ORGANIZER_NAME, p_email: "marija@test.local", p_phone: "", p_party: "", p_username: `${username}-org`, p_password: "Organizer-pass-123",
    });
    if (error) throw error;
    organizerRowId = data as string;
  }
  return organizerRowId;
}

async function lastChange(section: string) {
  const { data, error } = await admin.from("event_changes").select("side, changed_by, new_value").eq("event_id", eventId).eq("section", section).order("changed_at", { ascending: false }).limit(1);
  if (error) throw error;
  return data![0];
}

beforeAll(async () => {
  const { data: venue } = await admin.from("venues").insert({ name: `Change Writes ${stamp}` }).select("id").single();
  venueId = venue!.id;
  const { data: event } = await admin.from("events").insert({ venue_id: venueId, couple_names: "Writes & Test", event_date: "2030-06-01", guest_count_estimate: 50 }).select("id").single();
  eventId = event!.id;
  const { error } = await admin.rpc("create_event_credentials", { p_event_id: eventId, p_username: username, p_password: password });
  if (error) throw error;
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("couple write paths record changes", () => {
  it("guest count by the main login is Младенците", async () => {
    const res = await patchGuestCount(patch("/api/couple/guest-count", { guest_count_estimate: 80 }), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ guest_count_estimate: 80, updated_at: expect.any(String) });
    const c = await lastChange("guest_count");
    expect(c.side).toBe("couple");
    expect(c.changed_by).toBe("Младенците");
  });

  it("guest count by an organizer carries their name", async () => {
    const res = await patchGuestCount(patch("/api/couple/guest-count", { guest_count_estimate: 90 }, await organizer()), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const c = await lastChange("guest_count");
    expect(c.side).toBe("couple");
    expect(c.changed_by).toBe(ORGANIZER_NAME);
  });

  it("contact info is recorded as the couple, then as the organizer", async () => {
    const res = await patchContact(patch("/api/couple/contact-info", { contact_email: "a@test.local", contact_phone: "070111222" }), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, updated_at: expect.any(String) });
    let c = await lastChange("contact");
    expect(c.side).toBe("couple");
    expect(c.changed_by).toBe("Младенците");

    await patchContact(patch("/api/couple/contact-info", { contact_email: "b@test.local" }, await organizer()), { params: Promise.resolve({}) });
    c = await lastChange("contact");
    expect(c.changed_by).toBe(ORGANIZER_NAME);
  });
});

describe("someone else changed this (0225)", () => {
  async function stamps() {
    const { data } = await admin.from("events").select("guest_count_estimate, guest_count_updated_at, contact_email, contact_updated_at").eq("id", eventId).single();
    return data!;
  }

  it("a guest-count save from an older version is refused with the current estimate; the stamp it gets back works for the next save", async () => {
    const loaded = (await stamps()).guest_count_updated_at;
    await admin.from("events").update({ guest_count_estimate: 111 }).eq("id", eventId);
    const refused = await patchGuestCount(patch("/api/couple/guest-count", { guest_count_estimate: 222, updated_at: loaded }), { params: Promise.resolve({}) });
    expect(refused.status).toBe(409);
    const body = await refused.json();
    expect(body.error).toBe("Некој друг го измени ова во меѓувреме.");
    expect(body.current.guest_count_estimate).toBe(111);
    expect((await stamps()).guest_count_estimate).toBe(111);

    const ok = await patchGuestCount(patch("/api/couple/guest-count", { guest_count_estimate: 222, updated_at: body.current.updated_at }), { params: Promise.resolve({}) });
    expect(ok.status).toBe(200);
    const saved = await ok.json();
    const again = await patchGuestCount(patch("/api/couple/guest-count", { guest_count_estimate: 223, updated_at: saved.updated_at }), { params: Promise.resolve({}) });
    expect(again.status).toBe(200);
    // Without updated_at the route behaves as before (last write wins).
    expect((await patchGuestCount(patch("/api/couple/guest-count", { guest_count_estimate: 224 }), { params: Promise.resolve({}) })).status).toBe(200);
  });

  it("a contact save from an older version is refused with the current details", async () => {
    const loaded = (await stamps()).contact_updated_at;
    await admin.from("events").update({ contact_email: "theirs@test.local" }).eq("id", eventId);
    const refused = await patchContact(patch("/api/couple/contact-info", { contact_email: "mine@test.local", updated_at: loaded }), { params: Promise.resolve({}) });
    expect(refused.status).toBe(409);
    const body = await refused.json();
    expect(body.current.contact_email).toBe("theirs@test.local");
    expect((await stamps()).contact_email).toBe("theirs@test.local");

    const ok = await patchContact(patch("/api/couple/contact-info", { contact_email: "mine@test.local", updated_at: body.current.updated_at }), { params: Promise.resolve({}) });
    expect(ok.status).toBe(200);
    expect((await stamps()).contact_email).toBe("mine@test.local");
  });
});

describe("first login", () => {
  it("a successful login sets couple_first_login_at once", async () => {
    const before = await admin.from("events").select("couple_first_login_at").eq("id", eventId).single();
    expect(before.data!.couple_first_login_at).toBeNull();
    const doLogin = () =>
      login(new NextRequest("http://localhost/api/couple/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `cw-${stamp}` }, body: JSON.stringify({ username, password }) }));
    expect((await doLogin()).status).toBe(200);
    const first = (await admin.from("events").select("couple_first_login_at").eq("id", eventId).single()).data!.couple_first_login_at;
    expect(first).not.toBeNull();
    expect((await doLogin()).status).toBe(200);
    const second = (await admin.from("events").select("couple_first_login_at").eq("id", eventId).single()).data!.couple_first_login_at;
    expect(second).toBe(first);
  });
});
