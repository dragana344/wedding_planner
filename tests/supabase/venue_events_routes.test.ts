import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let venueId: string;
let userId: string;
let managerToken: string;
let eventId: string;
const EMAIL = `events-route-${stamp}@test.local`;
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

import { POST as createRoute } from "@/app/api/venue/events/route";
import { PATCH as updateRoute, DELETE as deleteRoute } from "@/app/api/venue/events/[eventId]/route";
import { PATCH as contactRoute } from "@/app/api/venue/events/[eventId]/contact/route";
import { PATCH as financeRoute } from "@/app/api/venue/events/[eventId]/finance/route";
import { GET as menuUsageRoute } from "@/app/api/venue/events/[eventId]/menu-usage/route";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";

function req(url: string, method: string, body: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers[MANAGER_TOKEN_HEADER] = token;
  return new NextRequest(`http://localhost${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
function ctx(eventId: string) {
  return { params: Promise.resolve({ eventId }) };
}

const validCreateBody = {
  couple_names: "Тест Пар", event_date: "2027-01-01", start_time: "18:00", end_time: "23:00", room_ids: [], menu_template_ids: [],
  contacts: { contact_email: "test@example.com", contact_phone: "070123456" },
  credentials: { username: `test-par-${Date.now()}`, password: "a-strong-password-1" },
};

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Events Route Venue ${stamp}` }).select("id").single()).data!.id;
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId });
  const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Тест Менаџер", p_password: "manager-pass-1", p_is_owner: true })).data as string;
  managerToken = (await createManagerElevation(venueId, managerId, "Тест Менаџер", true)).token;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Постоечки Пар", event_date: "2027-02-01" }).select("id").single()).data!.id;
});
afterAll(async () => {
  if (userId) await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().eq("id", venueId);
});

describe("POST /api/venue/events", () => {
  it("says the couple's username is taken instead of 'could not be saved' (regression: the wizard path lost this)", async () => {
    const credentials = { username: `zafateno-${Date.now()}`, password: "a-strong-password-1" };
    const first = await createRoute(req("/api/venue/events", "POST", { ...validCreateBody, credentials }, managerToken), { params: Promise.resolve({}) });
    expect(first.status).toBe(200);
    const second = await createRoute(
      req("/api/venue/events", "POST", { ...validCreateBody, couple_names: "Друг пар", credentials }, managerToken),
      { params: Promise.resolve({}) },
    );
    expect(second.status).toBe(400);
    expect((await second.json()).error).toBe("Корисничкото име е веќе зафатено. Изберете друго.");
    // Nothing half-made: the second event rolled back with its login.
    const { data } = await admin.from("events").select("id").eq("venue_id", venueId).eq("couple_names", "Друг пар");
    expect(data).toEqual([]);
  });

  it("creates an event for an elevated manager, attributing the couple-login creation to them (0133)", async () => {
    const res = await createRoute(req("/api/venue/events", "POST", validCreateBody, managerToken), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.id).toBe("string");
    const row = (await admin.from("audit_log").select("manager_name").eq("event_id", body.id).eq("action", "couple_credentials_created").single()).data;
    expect(row!.manager_name).toBe("Тест Менаџер");
  });

  it("creates the event in a hall when the package has no seating: only the layout of its own is left out", async () => {
    const roomId = (await admin.from("rooms").insert({ venue_id: venueId, name: "Сала без распоред" }).select("id").single()).data!.id as string;
    await admin.from("venue_feature_overrides").upsert({ venue_id: venueId, feature_key: "seating", enabled: false });
    try {
      const table = { element_type: "table", table_type_id: null, x_cm: 10, y_cm: 10, width_cm: 160, length_cm: 160, rotation_deg: 0, label: "Маса 1", group_id: null, table_role: "guest" };
      const res = await createRoute(
        req("/api/venue/events", "POST", {
          ...validCreateBody, event_date: "2027-01-09", room_ids: [roomId], room_layouts: { [roomId]: [table] },
          credentials: { username: `bez-raspored-${Date.now()}`, password: "a-strong-password-1" },
        }, managerToken),
        { params: Promise.resolve({}) },
      );
      const body = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      const { data } = await admin.from("event_layout_elements").select("id").eq("event_id", body.id);
      expect(data).toEqual([]);
    } finally {
      await admin.from("venue_feature_overrides").delete().eq("venue_id", venueId).eq("feature_key", "seating");
    }
  });

  it("refuses with no manager token", async () => {
    const res = await createRoute(req("/api/venue/events", "POST", validCreateBody), { params: Promise.resolve({}) });
    expect(res.status).toBe(403);
  });

  it("refuses with an invalid manager token", async () => {
    const res = await createRoute(req("/api/venue/events", "POST", validCreateBody, "0".repeat(64)), { params: Promise.resolve({}) });
    expect(res.status).toBe(403);
  });

  it("gives a specific message for a malformed or non-existent date, not a generic save failure (final review finding)", async () => {
    for (const badDate of ["not-a-date", "2027/01/01", "2026-02-30"]) {
      const res = await createRoute(req("/api/venue/events", "POST", { ...validCreateBody, event_date: badDate }, managerToken), { params: Promise.resolve({}) });
      expect(res.status, badDate).toBe(400);
      expect((await res.json()).error, badDate).toBe("Внесете важечки датум (ГГГГ-ММ-ДД).");
    }
  });
});

describe("event times through the routes (0191)", () => {
  it("POST refuses an event without an end or a start time, in plain words", async () => {
    for (const [field, message] of [["end_time", "Внесете крај на настанот."], ["start_time", "Внесете почеток на настанот."]] as const) {
      for (const value of [null, undefined, ""]) {
        const res = await createRoute(req("/api/venue/events", "POST", { ...validCreateBody, [field]: value }, managerToken), { params: Promise.resolve({}) });
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe(message);
      }
    }
  });

  it("PATCH: an older event without an end time saves other fields, but a new date asks for the end", async () => {
    const old = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Стар Настан", event_date: "2027-04-01", start_time: "18:00" }).select("id").single()).data!.id;
    const body = {
      couple_names: "Стар Настан 2", event_date: "2027-04-01", start_time: "18:00", end_time: null,
      status: "confirmed", event_type: "wedding", guest_count_estimate: 70, room_ids: [], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: null,
    };
    expect((await updateRoute(req(`/api/venue/events/${old}`, "PATCH", body, managerToken), ctx(old))).status).toBe(200);
    expect((await admin.from("events").select("couple_names, guest_count_estimate").eq("id", old).single()).data).toEqual({ couple_names: "Стар Настан 2", guest_count_estimate: 70 });

    const moved = await updateRoute(req(`/api/venue/events/${old}`, "PATCH", { ...body, event_date: "2027-04-02" }, managerToken), ctx(old));
    expect(moved.status).toBeGreaterThanOrEqual(400);
    expect((await moved.json()).error).toBe("Внесете крај на настанот.");
    expect((await admin.from("events").select("event_date").eq("id", old).single()).data!.event_date).toBe("2027-04-01");

    expect((await updateRoute(req(`/api/venue/events/${old}`, "PATCH", { ...body, event_date: "2027-04-02", end_time: "23:00" }, managerToken), ctx(old))).status).toBe(200);
    expect((await admin.from("events").select("event_date, end_time").eq("id", old).single()).data).toEqual({ event_date: "2027-04-02", end_time: "23:00:00" });
  });
});

describe("PATCH/DELETE /api/venue/events/[eventId]", () => {
  it("updates an event for an elevated manager, attributing it to them (0133)", async () => {
    const res = await updateRoute(
      req(`/api/venue/events/${eventId}`, "PATCH", {
        couple_names: "Изменет Пар", event_date: "2027-02-02", start_time: "18:00", end_time: "23:00",
        status: "confirmed", event_type: "wedding", guest_count_estimate: 50, room_ids: [], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: null,
      }, managerToken),
      ctx(eventId),
    );
    expect(res.status).toBe(200);
    const row = (await admin.from("audit_log").select("manager_name").eq("event_id", eventId).eq("action", "event_updated").single()).data;
    expect(row!.manager_name).toBe("Тест Менаџер");
  });

  it("saves the per-event self-editing override (Project A §4)", async () => {
    const res = await updateRoute(
      req(`/api/venue/events/${eventId}`, "PATCH", {
        couple_names: "Изменет Пар", event_date: "2027-02-02", start_time: "18:00", end_time: "23:00",
        status: "confirmed", event_type: "wedding", guest_count_estimate: 50, room_ids: [], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: false,
      }, managerToken),
      ctx(eventId),
    );
    expect(res.status).toBe(200);
    expect((await admin.from("events").select("seating_self_edit_enabled").eq("id", eventId).single()).data!.seating_self_edit_enabled).toBe(false);
  });

  it("deletes an event and attributes it to the elevated manager (0133)", async () => {
    const throwaway = (await admin.from("events").insert({ venue_id: venueId, couple_names: "За бришење", event_date: "2027-03-01" }).select("id").single()).data!.id;
    const res = await deleteRoute(req(`/api/venue/events/${throwaway}`, "DELETE", undefined, managerToken), ctx(throwaway));
    expect(res.status).toBe(200);
    const row = (await admin.from("audit_log").select("manager_name").eq("event_id", throwaway).eq("action", "event_deleted").single()).data;
    expect(row!.manager_name).toBe("Тест Менаџер");
  });

  it("refuses an update with no manager token", async () => {
    const res = await updateRoute(
      req(`/api/venue/events/${eventId}`, "PATCH", {
        couple_names: "X", event_date: "2027-02-02", start_time: "18:00", end_time: "23:00",
        status: "confirmed", event_type: "wedding", guest_count_estimate: null, room_ids: [], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: null,
      }),
      ctx(eventId),
    );
    expect(res.status).toBe(403);
  });

  it("refuses a delete with no manager token", async () => {
    const res = await deleteRoute(req(`/api/venue/events/${eventId}`, "DELETE", undefined), ctx(eventId));
    expect(res.status).toBe(403);
  });
});

describe("PATCH /api/venue/events/[eventId]/contact and /finance", () => {
  it("updates contact info for an elevated manager, attributing it to them (0133) without leaking the new values into the log", async () => {
    const res = await contactRoute(
      req(`/api/venue/events/${eventId}/contact`, "PATCH", { contact_email: "new@example.com", contact_phone: "070999999", contact_email_2: null }, managerToken),
      ctx(eventId),
    );
    expect(res.status).toBe(200);
    const row = (await admin.from("audit_log").select("*").eq("event_id", eventId).eq("action", "event_contact_updated").single()).data;
    expect(row!.manager_name).toBe("Тест Менаџер");
    expect(JSON.stringify(row)).not.toContain("new@example.com");
  });

  it("refuses finance update with no manager token", async () => {
    const res = await financeRoute(req(`/api/venue/events/${eventId}/finance`, "PATCH", { total_price: 1000, deposit_paid: 200 }), ctx(eventId));
    expect(res.status).toBe(403);
  });

  it("updates finance info for an elevated manager, attributing it to them (0133)", async () => {
    const res = await financeRoute(
      req(`/api/venue/events/${eventId}/finance`, "PATCH", { total_price: 1500, deposit_paid: 300 }, managerToken),
      ctx(eventId),
    );
    expect(res.status).toBe(200);
    const row = (await admin.from("audit_log").select("manager_name").eq("event_id", eventId).eq("action", "event_finance_updated").single()).data;
    expect(row!.manager_name).toBe("Тест Менаџер");
  });

  it("refuses a deposit greater than the total price, even for an elevated manager (final review finding: only the form checked this)", async () => {
    const res = await financeRoute(
      req(`/api/venue/events/${eventId}/finance`, "PATCH", { total_price: 1000, deposit_paid: 2000 }, managerToken),
      ctx(eventId),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Капарот не може да биде поголем од вкупната цена.");
  });
});

describe("GET /api/venue/events/[eventId]/menu-usage", () => {
  it("manager gets per-menu guest counts, staff 403", async () => {
    const a = (await admin.from("menu_templates").insert({ venue_id: venueId, name: "Употреба А" }).select("id").single()).data!.id;
    const b = (await admin.from("menu_templates").insert({ venue_id: venueId, name: "Употреба Б" }).select("id").single()).data!.id;
    await admin.from("event_menu_templates").insert([{ event_id: eventId, menu_template_id: a }, { event_id: eventId, menu_template_id: b }]);
    const g1 = (await admin.from("event_guests").insert({ event_id: eventId, full_name: "Г1" }).select("id").single()).data!.id;
    const g2 = (await admin.from("event_guests").insert({ event_id: eventId, full_name: "Г2" }).select("id").single()).data!.id;
    await admin.from("event_guest_menu_counts").insert([
      { guest_id: g1, menu_template_id: a, count: 2 },
      { guest_id: g2, menu_template_id: a, count: 1 },
    ]);

    const res = await menuUsageRoute(req(`/api/venue/events/${eventId}/menu-usage`, "GET", undefined, managerToken), ctx(eventId));
    expect(res.status).toBe(200);
    expect((await res.json()).usage).toEqual({ [a]: 2, [b]: 0 });

    const denied = await menuUsageRoute(req(`/api/venue/events/${eventId}/menu-usage`, "GET", undefined), ctx(eventId));
    expect(denied.status).toBe(403);
  });
});

describe("Past events: planning is read-only server-side (security review fix); the venue's business stays open (decision 4)", () => {
  let pastEventId: string;
  beforeAll(async () => {
    pastEventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Минат Пар", event_date: "2000-01-01" }).select("id").single()).data!.id;
  });
  afterAll(async () => {
    await admin.from("events").delete().eq("id", pastEventId);
  });

  it("refuses PATCH /events/[eventId] with 409, for an elevated manager", async () => {
    const res = await updateRoute(
      req(`/api/venue/events/${pastEventId}`, "PATCH", {
        couple_names: "X", event_date: "2000-01-01", start_time: null, end_time: null,
        status: "confirmed", event_type: "wedding", guest_count_estimate: null, room_ids: [], added_menu_ids: [], removed_menu_ids: [], seating_self_edit_enabled: null,
      }, managerToken),
      ctx(pastEventId),
    );
    expect(res.status).toBe(409);
  });

  it("still allows DELETE for a past event — deleting the whole event is a staff choice, never automatic, unlike editing it", async () => {
    const throwaway = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Избриши Ме", event_date: "2000-01-01" }).select("id").single()).data!.id;
    const res = await deleteRoute(req(`/api/venue/events/${throwaway}`, "DELETE", undefined, managerToken), ctx(throwaway));
    expect(res.status).toBe(200);
  });

  it("allows PATCH /events/[eventId]/contact after the event", async () => {
    const res = await contactRoute(
      req(`/api/venue/events/${pastEventId}/contact`, "PATCH", { contact_email: "x@example.com", contact_phone: "070000000", contact_email_2: null }, managerToken),
      ctx(pastEventId),
    );
    expect(res.status).toBe(200);
  });

  it("allows PATCH /events/[eventId]/finance after the event (the final payment comes after it)", async () => {
    const res = await financeRoute(
      req(`/api/venue/events/${pastEventId}/finance`, "PATCH", { total_price: 1000, deposit_paid: 200 }, managerToken),
      ctx(pastEventId),
    );
    expect(res.status).toBe(200);
  });
});
