import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";

// "Погледни како локалот" (lib/admin/inspect.ts), the venue page's storage
// panel (lib/admin/storage.ts) and tickets panel (lib/admin/venue-tickets.ts),
// and 0207's service-role functions behind them. The guard is mocked (a DB
// test has no Next request): it admits by default, and the last test makes
// it refuse to prove every read goes through it.
const { requireAdmin } = vi.hoisted(() => ({
  requireAdmin: vi.fn(async () => ({ adminUserId: "00000000-0000-4000-8000-0000000000e3", requestId: "req-inspect" })),
}));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin }));

import {
  getInspectOverview, getInspectSettings, getInspectVenue, listInspectEvents, listInspectHalls, listInspectManagers, listInspectMenus,
  listInspectReservationDays, recordInspection, INSPECT_EVENTS_PAGE_SIZE,
} from "@/lib/admin/inspect";
import { getVenueStorage, getVenuesStorageTotals } from "@/lib/admin/storage";
import { listVenueTickets } from "@/lib/admin/venue-tickets";
import { addDaysToIso, todayIn } from "@/lib/date";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const tag = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const today = todayIn();
// The guest/couple personal data this view must never return.
const SECRETS = [`Тајна Гостинка ${tag}`, `secret-${tag}@example.com`, `070-${tag}`, `Ореви ${tag}`, `Резервирал ${tag}`, `Гостин ${tag}`];
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");

let venueId: string;
let roomId: string;
let upcomingId: string;
let pastId: string;
const invitationPaths: string[] = [];

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw error;
  return data as NonNullable<T>;
}

beforeAll(async () => {
  venueId = (await must(admin.from("venues").insert({ name: `Inspect ${tag}`, address: "Ул. Тест 1", rsvp_deadline_days: 10 }).select("id").single())).id;
  roomId = (await must(admin.from("rooms").insert({ venue_id: venueId, name: "Голема сала", width_cm: 2000, height_cm: 1500 }).select("id").single())).id;
  await must(admin.from("rooms").insert({ venue_id: venueId, name: "Стара сала", archived_at: new Date().toISOString() }));
  const tableType = await must(
    admin.from("table_types").insert({ room_id: roomId, name: "Кружна", shape: "round", seats: 10, width_cm: 180, length_cm: 180, quantity: 12 }).select("id").single()
  );
  await must(admin.from("room_layout_elements").insert({ room_id: roomId, element_type: "table", table_type_id: tableType.id, x_cm: 0, y_cm: 0, width_cm: 180, length_cm: 180 }));
  await must(admin.from("venue_managers").insert({ venue_id: venueId, name: "Сопственик Тест", password_hash: "$2a$10$abcdefghijklmnopqrstuv", is_owner: true }));

  const event = (date: string, extra: Record<string, unknown> = {}) =>
    must(
      admin
        .from("events")
        .insert({
          venue_id: venueId, couple_names: `Пар ${date} ${tag}`, event_date: date, start_time: "18:00", end_time: "23:00", event_type: "wedding",
          contact_email: `secret-${tag}@example.com`, contact_phone: `070-${tag}`, guest_count_estimate: 120, ...extra,
        })
        .select("id")
        .single()
    );
  upcomingId = (await event(addDaysToIso(today, 10), { contracted_guests: 110 })).id;
  pastId = (await event(addDaysToIso(today, -10))).id;
  await must(admin.from("event_rooms").insert({ event_id: upcomingId, room_id: roomId }));
  await must(
    admin.from("event_guests").insert([
      { event_id: upcomingId, full_name: `Тајна Гостинка ${tag}`, party_size: 3, rsvp_status: "confirmed", allergies: `Ореви ${tag}`, email: `secret-${tag}@example.com` },
      { event_id: upcomingId, full_name: `Гостин ${tag}`, party_size: 2, rsvp_status: "declined", allergies: null, email: null },
    ])
  );

  const menu = await must(admin.from("menu_templates").insert({ venue_id: venueId, name: "Свадбено мени" }).select("id").single());
  const item = await must(admin.from("menu_items").insert({ venue_id: venueId, course: "main", name: "Пастрмка", tiers: ["special"] }).select("id").single());
  await must(admin.from("menu_template_items").insert({ menu_template_id: menu.id, menu_item_id: item.id }));
  await must(admin.from("event_menu_templates").insert({ event_id: upcomingId, menu_template_id: menu.id }));

  await must(
    admin.from("reservations").insert([
      { venue_id: venueId, room_id: roomId, guest_name: `Резервирал ${tag}`, phone: `070-${tag}`, date: addDaysToIso(today, 2), start_time: "12:00", party_size: 4, status: "reserved" },
      { venue_id: venueId, room_id: roomId, guest_name: `Резервирал ${tag}`, phone: `070-${tag}`, date: addDaysToIso(today, 2), start_time: "14:00", party_size: 6, status: "reserved" },
      { venue_id: venueId, room_id: roomId, guest_name: `Резервирал ${tag}`, phone: `070-${tag}`, date: addDaysToIso(today, 2), start_time: "16:00", party_size: 9, status: "cancelled" },
    ])
  );

  const consent_at = new Date().toISOString();
  await must(
    admin.from("event_photos").insert([
      { event_id: upcomingId, storage_path: `${upcomingId}/photos/${tag}-1.jpg`, bytes: 3_000_000, mime: "image/jpeg", uploader_name: `Гостин ${tag}`, consent_at },
      { event_id: upcomingId, storage_path: `${upcomingId}/photos/${tag}-2.jpg`, bytes: 1_000_000, mime: "image/jpeg", uploader_name: null, consent_at },
      { event_id: pastId, storage_path: `${pastId}/videos/${tag}-1.mp4`, bytes: 50_000_000, mime: "video/mp4", uploader_name: null, consent_at },
    ])
  );
  await must(
    admin.from("event_greetings").insert({
      event_id: upcomingId, first_name: `Гостин ${tag}`, last_name: "", message: "Честитки", video_path: `${upcomingId}/greetings/${tag}.mp4`, video_bytes: 7_000_000,
    })
  );
  const invitationPath = `${upcomingId}-${tag}.png`;
  const { error: uploadError } = await admin.storage.from("invitation-photos").upload(invitationPath, PNG, { contentType: "image/png" });
  if (uploadError) throw uploadError;
  invitationPaths.push(invitationPath);

  await must(
    admin.from("support_tickets").insert([
      { venue_id: venueId, submitted_by: "venue", name: "Менаџер", problem: `Локалот прашува ${tag}`, description: "Опис", event_id: null, routed_to: "admin", awaiting_admin: true, last_message_at: "2026-01-02T10:00:00Z" },
      {
        venue_id: venueId, event_id: upcomingId, submitted_by: "couple", name: "Пар", problem: `Парот прашува ${tag}`, description: "Опис",
        routed_to: "venue", awaiting_admin: false, last_message_at: "2026-01-03T10:00:00Z",
      },
    ])
  );
});

afterAll(async () => {
  if (invitationPaths.length) await admin.storage.from("invitation-photos").remove(invitationPaths);
  await admin.from("audit_log").delete().eq("venue_id", venueId).eq("action", "admin_inspected_venue");
  await admin.from("venues").delete().eq("id", venueId);
});

const noSecrets = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const s of SECRETS) expect(text, s).not.toContain(s);
};

describe("inspect: read-only look at one venue", () => {
  it("reads the venue's header, with the restriction level when one is set", async () => {
    const venue = await getInspectVenue(venueId);
    expect(venue).toMatchObject({ id: venueId, name: `Inspect ${tag}`, restriction: null });
    await must(admin.from("venues").update({ restriction: "read_only", restriction_reason: "Доцни" }).eq("id", venueId));
    try {
      expect((await getInspectVenue(venueId))!.restriction).toEqual({ level: "read_only", reason: "Доцни" });
    } finally {
      await must(admin.from("venues").update({ restriction: "none", restriction_reason: null }).eq("id", venueId));
    }
    expect(await getInspectVenue("not-a-uuid")).toBeNull();
    expect(await getInspectVenue("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("counts what the venue has", async () => {
    const overview = await getInspectOverview(venueId);
    expect(overview).toMatchObject({
      events: 2, upcomingEvents: 1, cancelledEvents: 0, halls: 1, archivedHalls: 1, tables: 12, menus: 1, managers: 1, lastSignInAt: null,
      reservationsNext30Days: 2,
    });
    expect(overview.storageBytes).toBe(3_000_000 + 1_000_000 + 50_000_000 + 7_000_000 + PNG.length);
  });

  it("lists events upcoming first with times, halls, status and guest numbers, but no guest or contact data", async () => {
    const { events, total, pageCount } = await listInspectEvents(venueId, 1);
    expect(total).toBe(2);
    expect(pageCount).toBe(1);
    expect(events.map((e) => e.id)).toEqual([upcomingId, pastId]);
    expect(events[0]).toMatchObject({
      startTime: "18:00:00", endTime: "23:00:00", status: "preparation", type: "wedding", halls: ["Голема сала"],
      guestEstimate: 120, contractedGuests: 110, finalGuests: 3, finalGuestsSource: "confirmed",
    });
    expect(events[1]).toMatchObject({ halls: [], finalGuests: 120, finalGuestsSource: "estimate" });
    noSecrets(events);
    for (const key of Object.keys(events[0])) expect(key).not.toMatch(/contact|email|phone|price|paid/i);
  });

  it("pages events across the upcoming/past boundary", async () => {
    const extra = Array.from({ length: INSPECT_EVENTS_PAGE_SIZE }, (_, i) => ({
      venue_id: venueId, couple_names: `Пагинација ${i}`, event_date: addDaysToIso(today, 100 + i), start_time: "10:00", end_time: "11:00",
    }));
    const ids = (await must(admin.from("events").insert(extra).select("id"))).map((r) => r.id);
    try {
      const first = await listInspectEvents(venueId, 1);
      const second = await listInspectEvents(venueId, 2);
      expect(first.total).toBe(INSPECT_EVENTS_PAGE_SIZE + 2);
      expect(first.pageCount).toBe(2);
      expect(first.events).toHaveLength(INSPECT_EVENTS_PAGE_SIZE);
      expect(first.events[0].id).toBe(upcomingId);
      // Every upcoming one first (26), then the past one.
      expect(second.events.map((e) => e.id)).toEqual([ids.at(-1), pastId]);
      expect((await listInspectEvents(venueId, 99)).events.map((e) => e.id)).toEqual(second.events.map((e) => e.id));
    } finally {
      await admin.from("events").delete().in("id", ids);
    }
  });

  it("gives reservations as totals per day only", async () => {
    const days = await listInspectReservationDays(venueId, today);
    expect(days).toEqual([{ day: addDaysToIso(today, 2), reservations: 2, people: 10, cancelled: 1, forEvents: 0 }]);
    expect(await listInspectReservationDays(venueId, addDaysToIso(today, 40))).toEqual([]);
    noSecrets(days);
  });

  it("lists halls with their tables, menus with their use, managers by name and a settings summary", async () => {
    const halls = await listInspectHalls(venueId);
    expect(halls.map((h) => [h.name, h.archived])).toEqual([["Голема сала", false], ["Стара сала", true]]);
    expect(halls[0]).toMatchObject({ sizeM: "20 × 15 m", tableTypes: [{ name: "Кружна", seats: 10, quantity: 12 }], placedTables: 1 });

    expect(await listInspectMenus(venueId)).toEqual({ dishes: 1, menus: [{ id: expect.any(String), name: "Свадбено мени", archived: false, items: 1, usedByEvents: 1 }] });

    const managers = await listInspectManagers(venueId);
    expect(managers).toEqual([{ id: expect.any(String), name: "Сопственик Тест", isOwner: true, createdAt: expect.any(String), locked: false }]);
    expect(JSON.stringify(managers)).not.toContain("$2a$");

    expect(await getInspectSettings(venueId)).toMatchObject({ address: "Ул. Тест 1", rsvpDeadlineDays: 10, hasLogo: false, termsVersion: null, featureOverrides: 0 });
  });

  it("audits every view with the section only", async () => {
    await recordInspection(venueId, "events");
    const { data } = await admin.from("audit_log").select("actor_type, actor_id, action, details, request_id").eq("venue_id", venueId).eq("action", "admin_inspected_venue");
    expect(data).toEqual([
      { actor_type: "admin", actor_id: "00000000-0000-4000-8000-0000000000e3", action: "admin_inspected_venue", details: { section: "events" }, request_id: "req-inspect" },
    ]);
  });
});

describe("storage per venue and per event", () => {
  it("sums photos, videos, greeting videos and invitation photos, heaviest event first", async () => {
    const storage = await getVenueStorage(venueId);
    expect(storage.photos).toEqual({ bytes: 4_000_000, count: 2 });
    expect(storage.videos).toEqual({ bytes: 50_000_000, count: 1 });
    expect(storage.greetings).toEqual({ bytes: 7_000_000, count: 1 });
    expect(storage.invitations).toEqual({ bytes: PNG.length, count: 1 });
    expect(storage.totalBytes).toBe(61_000_000 + PNG.length);
    expect(storage.eventsWithFiles).toBe(2);
    expect(storage.topEvents.map((e) => [e.eventId, e.files])).toEqual([[pastId, 1], [upcomingId, 4]]);
    expect(storage.topEvents[0]).toMatchObject({ date: addDaysToIso(today, -10), coupleNames: `Пар ${addDaysToIso(today, -10)} ${tag}` });
    noSecrets(storage);
  });

  // 0208: the venue's own files and pending leftovers count too, each on its own line.
  it("adds the venue's logo, showcase and menu photos and pending uploads, and totals each venue", async () => {
    const files: [string, string][] = [
      ["event-showcase-photos", `${venueId}/logo-${tag}.png`],
      ["event-showcase-photos", `${venueId}/${upcomingId}-${tag}.png`],
      ["menu-item-photos", `${venueId}/item-${tag}.png`],
      ["event-showcase-photos", `pending/${venueId}/${crypto.randomUUID()}`],
      ["event-media-uploads", `pending/${upcomingId}/${crypto.randomUUID()}`],
    ];
    try {
      for (const [bucket, path] of files) {
        const { error } = await admin.storage.from(bucket).upload(path, PNG, { contentType: "image/png" });
        if (error) throw error;
      }
      const storage = await getVenueStorage(venueId);
      expect(storage.venue).toEqual({
        logo: { bytes: PNG.length, count: 1 },
        showcase: { bytes: PNG.length, count: 1 },
        menu: { bytes: PNG.length, count: 1 },
        pending: { bytes: 2 * PNG.length, count: 2 },
      });
      // The per-event numbers stay as they were.
      expect(storage.photos).toEqual({ bytes: 4_000_000, count: 2 });
      expect(storage.totalBytes).toBe(61_000_000 + 6 * PNG.length);
      expect((await getInspectOverview(venueId)).storageBytes).toBe(61_000_000 + 6 * PNG.length);
      const totals = await getVenuesStorageTotals([venueId]);
      expect(totals.get(venueId)).toBe(61_000_000 + 6 * PNG.length);
      noSecrets(storage);
    } finally {
      for (const [bucket, path] of files) await admin.storage.from(bucket).remove([path]);
    }
  });
});

describe("the venue's support tickets", () => {
  it("lists the venue's own and its couples' tickets, newest first, with where each one is", async () => {
    const { rows, total } = await listVenueTickets(venueId);
    expect(total).toBe(2);
    expect(rows.map((r) => [r.subject, r.source, r.routing, r.coupleNames])).toEqual([
      [`Парот прашува ${tag}`, "couple", "venue", `Пар ${addDaysToIso(today, 10)} ${tag}`],
      [`Локалот прашува ${tag}`, "venue", "admin", null],
    ]);
  });
});

describe("0207 functions", () => {
  it("are callable by the service role only", async () => {
    const db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await db.connect();
    try {
      for (const fn of [
        "public.admin_venue_storage(uuid)",
        "public.admin_venue_reservation_days(uuid, date, date)",
        "public.admin_event_guest_numbers(uuid[])",
        // 0208
        "public.admin_venue_storage_extra(uuid)",
        "public.admin_venues_storage_totals(uuid[])",
        "public.admin_stale_venue_ticket_ids(date, integer)",
      ]) {
        const { rows } = await db.query(
          `select has_function_privilege('anon', $1, 'EXECUTE') as anon, has_function_privilege('authenticated', $1, 'EXECUTE') as auth,
                  has_function_privilege('service_role', $1, 'EXECUTE') as service`,
          [fn]
        );
        expect(rows[0], fn).toEqual({ anon: false, auth: false, service: true });
      }
    } finally {
      await db.end();
    }
  });
});

describe("authorization", () => {
  it("every read refuses a caller who is not an admin", async () => {
    requireAdmin.mockRejectedValue(new Error("Admin access required."));
    try {
      const calls = [
        getInspectVenue(venueId), getInspectOverview(venueId), listInspectEvents(venueId, 1), listInspectReservationDays(venueId, today),
        listInspectHalls(venueId), listInspectMenus(venueId), listInspectManagers(venueId), getInspectSettings(venueId), recordInspection(venueId, "overview"),
        getVenueStorage(venueId), getVenuesStorageTotals([venueId]), listVenueTickets(venueId),
      ];
      for (const call of calls) await expect(call).rejects.toThrow("Admin access required.");
    } finally {
      requireAdmin.mockResolvedValue({ adminUserId: "00000000-0000-4000-8000-0000000000e3", requestId: "req-inspect" });
    }
  });
});

// 0214: agenda items' photos (private event-media bucket, <event>/agenda/) count, only for this venue's events.
describe("agenda photos in storage", () => {
  it("counts the venue's agenda photos on their own line and in every total, and ignores another venue's", async () => {
    const other = (await admin.from("venues").insert({ name: `Agenda Other ${tag}` }).select("id").single()).data!.id as string;
    const otherEvent = (await admin.from("events").insert({ venue_id: other, couple_names: `Друг ${tag}`, event_date: "2027-05-01" }).select("id").single()).data!.id as string;
    const mine = `${upcomingId}/agenda/${crypto.randomUUID()}.png`;
    const theirs = `${otherEvent}/agenda/${crypto.randomUUID()}.png`;
    try {
      const before = await getVenueStorage(venueId);
      for (const path of [mine, theirs]) {
        const { error } = await admin.storage.from("event-media").upload(path, PNG, { contentType: "image/png" });
        if (error) throw error;
      }
      const storage = await getVenueStorage(venueId);
      expect(storage.agendaPhotos).toEqual({ bytes: PNG.length, count: 1 });
      expect(storage.totalBytes).toBe(before.totalBytes + PNG.length);
      expect(storage.photos).toEqual(before.photos);
      expect(storage.venue).toEqual(before.venue);
      expect((await getVenuesStorageTotals([venueId])).get(venueId)).toBe(before.totalBytes + PNG.length);
      expect((await getVenueStorage(other)).agendaPhotos).toEqual({ bytes: PNG.length, count: 1 });
      noSecrets(storage);
    } finally {
      await admin.storage.from("event-media").remove([mine, theirs]);
      await admin.from("venues").delete().eq("id", other);
    }
  });
});
