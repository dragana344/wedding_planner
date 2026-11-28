import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Group C task 1 (decisions 1, 7): event lists never lose events (no "1000
// oldest" cut), pages line up at their edges, counts come from the database,
// and one search box finds events and reservations over every date by name,
// phone, date and hall — the couple's phone only with a manager login (0117).

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const EMAIL = `event-lists-${stamp}@test.local`;
const PASSWORD = "staff-password-123";

let venueId: string;
let edgeVenueId: string;
let otherVenueId: string;
let userId: string;
let crystalId: string;
let terraceId: string;
let anaId: string;
let todayEventId: string;
let reservationId: string;
let managerToken: string;
let staffClient: SupabaseClient;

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

import { GET as listRoute } from "@/app/api/venue/events/list/route";
import { GET as rangeRoute } from "@/app/api/venue/events/range/route";
import { GET as countsRoute } from "@/app/api/venue/events/counts/route";
import { GET as searchRoute } from "@/app/api/venue/events/search/route";
import { GET as reservationSearchRoute } from "@/app/api/venue/reservations/search/route";
import { GET as privateRoute } from "@/app/api/venue/events/private/route";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";
import { getEventCounts, listEventsPage, listEventsWithDetails, listEventPrivateDetails } from "@/lib/venue/events";
import { searchEvents, searchReservations } from "@/lib/venue/venue-search";
import { EVENT_PAGE_SIZE, viewQuery } from "@/lib/venue/event-windows";
import { addDaysToIso, todayIn } from "@/lib/date";

const today = todayIn();
const BULK_PAST = 1050;
const BULK_FUTURE = 50;

function get(route: (r: NextRequest) => Promise<Response>, url: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers[MANAGER_TOKEN_HEADER] = token;
  return route(new NextRequest(`http://localhost${url}`, { headers }));
}

/** 2015-01-01 + n days, all safely in the past. */
function pastDate(n: number) {
  return addDaysToIso("2015-01-01", n);
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Lists ${stamp}` }).select("id").single()).data!.id;
  edgeVenueId = (await admin.from("venues").insert({ name: `Lists Edge ${stamp}` }).select("id").single()).data!.id;
  otherVenueId = (await admin.from("venues").insert({ name: `Lists Other ${stamp}` }).select("id").single()).data!.id;
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId });

  crystalId = (await admin.from("rooms").insert({ venue_id: venueId, name: "Сала Кристал" }).select("id").single()).data!.id;
  terraceId = (await admin.from("rooms").insert({ venue_id: venueId, name: "Тераса" }).select("id").single()).data!.id;

  // More than the API's 1000-row cap: none may be lost.
  const bulk = [
    ...Array.from({ length: BULK_PAST }, (_, i) => ({ venue_id: venueId, couple_names: `Стар ${i}`, event_date: pastDate(i), guest_count_estimate: 10 })),
    ...Array.from({ length: BULK_FUTURE }, (_, i) => ({ venue_id: venueId, couple_names: `Иден ${i}`, event_date: addDaysToIso("2098-01-01", i), guest_count_estimate: 10 })),
  ];
  for (let i = 0; i < bulk.length; i += 500) {
    const { error: bulkError } = await admin.from("events").insert(bulk.slice(i, i + 500));
    if (bulkError) throw bulkError;
  }
  const insertEvent = async (row: Record<string, unknown>) => (await admin.from("events").insert({ venue_id: venueId, ...row }).select("id").single()).data!.id as string;
  anaId = await insertEvent({ couple_names: "Ана & Марко", event_date: "2099-06-12", start_time: "18:00", contact_phone: "070 123 456", status: "confirmed" });
  await admin.from("event_rooms").insert({ event_id: anaId, room_id: crystalId });
  await insertEvent({ couple_names: "100% Љубов", event_date: "2016-02-02" });
  await insertEvent({ couple_names: "a_b прослава", event_date: "2016-02-03" });
  // Decoys a literal % or _ must not match: "a?b" and anything with a 0.
  await insertEvent({ couple_names: "axb забава", event_date: "2016-02-04" });
  await insertEvent({ couple_names: "Ljubica i Petar", event_date: "2014-03-08", status: "cancelled" });
  await admin.from("events").insert({ venue_id: otherVenueId, couple_names: "Ана & Марко", event_date: "2099-06-12", contact_phone: "070 123 456" });

  reservationId = (await admin.from("reservations").insert({
    venue_id: venueId, room_id: terraceId, guest_name: "Марија Петрова", phone: "+389 70 999 888", date: "2027-03-08", start_time: "20:00", party_size: 6,
  }).select("id").single()).data!.id;
  await admin.from("reservations").insert({ venue_id: venueId, room_id: terraceId, guest_name: "50% попуст", phone: "071000000", date: "2027-03-09", start_time: "12:00", party_size: 2 });

  // The page edge: exactly one page of events on one day (same time), plus one dated today.
  const edge = Array.from({ length: EVENT_PAGE_SIZE }, (_, i) => ({ venue_id: edgeVenueId, couple_names: `Раб ${i}`, event_date: "2099-01-01", start_time: "18:00" }));
  await admin.from("events").insert(edge);
  todayEventId = (await admin.from("events").insert({ venue_id: edgeVenueId, couple_names: "Денешен", event_date: today }).select("id").single()).data!.id;
  await admin.from("events").insert({ venue_id: edgeVenueId, couple_names: "Вчерашен", event_date: addDaysToIso(today, -1) });

  const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Менаџер", p_password: "manager-pass-1", p_is_owner: true })).data as string;
  managerToken = (await createManagerElevation(venueId, managerId, "Менаџер", true)).token;

  staffClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await staffClient.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
}, 120_000);

afterAll(async () => {
  if (userId) await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().in("id", [venueId, edgeVenueId, otherVenueId]);
}, 60_000);

const TOTAL = BULK_PAST + BULK_FUTURE + 5;

describe("no event is lost past 1000 (decision 1)", () => {
  it("the full list reads every page", async () => {
    const all = await listEventsWithDetails(venueId, staffClient);
    expect(all).toHaveLength(TOTAL);
    expect(new Set(all.map((e) => e.id)).size).toBe(TOTAL);
    // The newest one, which an oldest-first 1000-row cut used to drop.
    expect(all.at(-1)!.id).toBe(anaId);
    expect(all.find((e) => e.id === anaId)!.room_ids).toEqual([crystalId]);
  }, 60_000);

  it("Поминати starts from the newest past event; Претстојни from the nearest", async () => {
    const past = await listEventsPage(venueId, { ...viewQuery("past", today), offset: 0, limit: EVENT_PAGE_SIZE }, staffClient);
    expect(past.events).toHaveLength(EVENT_PAGE_SIZE);
    expect(past.hasMore).toBe(true);
    expect(past.events[0].event_date).toBe(pastDate(BULK_PAST - 1));
    const upcoming = await listEventsPage(venueId, { ...viewQuery("upcoming", today), offset: 0, limit: EVENT_PAGE_SIZE }, staffClient);
    expect(upcoming.events[0].event_date).toBe("2098-01-01");
    expect(upcoming.hasMore).toBe(true);
    // The last past page ends at the oldest event.
    const lastPast = await listEventsPage(venueId, { ...viewQuery("past", today), offset: BULK_PAST + 4 - 10, limit: EVENT_PAGE_SIZE }, staffClient);
    expect(lastPast.hasMore).toBe(false);
    expect(lastPast.events.at(-1)!.event_date).toBe("2014-03-08");
  });

  it("counts every event in the database, not the loaded ones", async () => {
    const counts = await getEventCounts(venueId, today, staffClient);
    expect(counts).toMatchObject({
      total: TOTAL,
      past_list: BULK_PAST + 4,
      upcoming_list: BULK_FUTURE + 1,
      after_today: BULK_FUTURE + 1,
      upcoming_active: BULK_FUTURE + 1,
      guests_active: (BULK_PAST + BULK_FUTURE) * 10,
    });
  });
});

describe("page edges", () => {
  it("exactly one page: no 'more'; one more event: a second page with just it, no doubles", async () => {
    const query = { from: "2099-01-01", order: "asc" as const, limit: EVENT_PAGE_SIZE };
    const first = await listEventsPage(edgeVenueId, { ...query, offset: 0 }, admin);
    expect(first.events).toHaveLength(EVENT_PAGE_SIZE);
    expect(first.hasMore).toBe(false);

    const { data: extra } = await admin.from("events").insert({ venue_id: edgeVenueId, couple_names: "Раб extra", event_date: "2099-01-01", start_time: "18:00" }).select("id").single();
    const again = await listEventsPage(edgeVenueId, { ...query, offset: 0 }, admin);
    expect(again.hasMore).toBe(true);
    const second = await listEventsPage(edgeVenueId, { ...query, offset: EVENT_PAGE_SIZE }, admin);
    expect(second.events).toHaveLength(1);
    expect(second.hasMore).toBe(false);
    const ids = [...again.events, ...second.events].map((e) => e.id);
    expect(new Set(ids).size).toBe(EVENT_PAGE_SIZE + 1);
    expect(ids).toContain(extra!.id);
    await admin.from("events").delete().eq("id", extra!.id);
  });

  it("an event dated today is upcoming, not past; yesterday is past", async () => {
    const upcoming = await listEventsPage(edgeVenueId, { ...viewQuery("upcoming", today), offset: 0, limit: 5 }, admin);
    expect(upcoming.events[0].id).toBe(todayEventId);
    const todayView = await listEventsPage(edgeVenueId, { ...viewQuery("today", today), offset: 0, limit: 5 }, admin);
    expect(todayView.events.map((e) => e.couple_names)).toEqual(["Денешен"]);
    const past = await listEventsPage(edgeVenueId, { ...viewQuery("past", today), offset: 0, limit: 5 }, admin);
    expect(past.events.map((e) => e.couple_names)).toEqual(["Вчерашен"]);
  });
});

describe("event search over every date (decision 7)", () => {
  const names = async (q: string, client: SupabaseClient = staffClient, canSearchPhone = false) =>
    (await searchEvents(venueId, q, today, client, { canSearchPhone })).hits.map((h) => h.couple_names);

  it("by name: any case, Cyrillic or Latin spelling, every word", async () => {
    expect(await names("АНА")).toEqual(["Ана & Марко"]);
    expect(await names("ana marko")).toEqual(["Ана & Марко"]);
    expect(await names("марко ана")).toEqual(["Ана & Марко"]);
    expect(await names("љубица")).toEqual(["Ljubica i Petar"]);
    expect(await names("ана петар")).toEqual([]);
  });

  it("by hall name, and with the hit's date, time, hall and status", async () => {
    const { hits } = await searchEvents(venueId, "кристал", today, staffClient);
    expect(hits).toEqual([
      { id: anaId, couple_names: "Ана & Марко", event_date: "2099-06-12", start_time: "18:00:00", end_time: null, status: "confirmed", event_type: "other", event_type_label: null, room_ids: [crystalId], unseenSections: [] },
    ]);
  });

  it("by date: dd.mm over every year, dd.mm.yyyy exactly", async () => {
    const { hits } = await searchEvents(venueId, "12.06", today, staffClient);
    expect(hits[0].couple_names).toBe("Ана & Марко");
    expect(hits.length).toBeGreaterThan(1);
    expect(hits.every((h) => h.event_date.endsWith("-06-12"))).toBe(true);
    expect(await names("12.06.2099")).toEqual(["Ана & Марко"]);
    expect(await names("12.06.2098")).toEqual([]);
    expect(await names("08.03.2014")).toEqual(["Ljubica i Petar"]);
  });

  it("% and _ are taken literally", async () => {
    expect(await names("0%")).toEqual(["100% Љубов"]);
    expect(await names("a_b")).toEqual(["a_b прослава"]);
    expect(await names("a%b")).toEqual([]);
  });

  it("finds an event among more than 1000, and stops at 50 with 'limited'", async () => {
    expect(await names("Стар 1049")).toEqual(["Стар 1049"]);
    const many = await searchEvents(venueId, "стар", today, staffClient);
    expect(many.hits).toHaveLength(50);
    expect(many.limited).toBe(true);
  });

  it("the couple's phone: never for plain staff, any format for a manager", async () => {
    const staff = await searchEvents(venueId, "070 123 456", today, staffClient);
    expect(staff).toMatchObject({ hits: [], phoneSkipped: true });
    const { error } = await staffClient.rpc("venue_search_events", {
      p_venue_id: venueId, p_words: [], p_alts: [], p_digits: "70123456", p_day: null, p_month: null, p_year: null, p_today: today, p_limit: 5,
    });
    expect(error?.code).toBe("42501");
    for (const typed of ["070 123 456", "+389 70 123 456", "070123456", "123 456"]) {
      expect(await names(typed, admin, true)).toEqual(["Ана & Марко"]);
    }
  });

  it("another venue's events: refused", async () => {
    const { error } = await staffClient.rpc("venue_search_events", {
      p_venue_id: otherVenueId, p_words: ["ана"], p_alts: ["ana"], p_digits: null, p_day: null, p_month: null, p_year: null, p_today: today, p_limit: 5,
    });
    expect(error?.code).toBe("42501");
  });
});

describe("reservation search over every date", () => {
  const guests = async (q: string) => (await searchReservations(venueId, q, today, staffClient)).hits.map((h) => h.guest_name);

  it("by name, phone (any format), date and hall", async () => {
    expect(await guests("марија")).toEqual(["Марија Петрова"]);
    expect(await guests("marija petrova")).toEqual(["Марија Петрова"]);
    expect(await guests("070 999 888")).toEqual(["Марија Петрова"]);
    expect(await guests("070999888")).toEqual(["Марија Петрова"]);
    expect(await guests("08.03")).toEqual(["Марија Петрова"]);
    expect(await guests("тераса")).toEqual(["Марија Петрова", "50% попуст"]);
    expect(await guests("0%")).toEqual(["50% попуст"]);
  });

  it("another venue's reservations stay hidden (RLS)", async () => {
    const { hits } = await searchReservations(otherVenueId, "марија", today, staffClient);
    expect(hits).toEqual([]);
  });
});

describe("routes", () => {
  it("list: a page of a view, one event by id, bad input refused", async () => {
    const res = await get(listRoute, "/api/venue/events/list?view=past&offset=0");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.events).toHaveLength(EVENT_PAGE_SIZE);
    expect(body.hasMore).toBe(true);
    expect(body.events[0].contact_phone).toBeNull();
    const one = await (await get(listRoute, `/api/venue/events/list?id=${anaId}`)).json();
    expect(one.events.map((e: { id: string }) => e.id)).toEqual([anaId]);
    expect((await get(listRoute, "/api/venue/events/list?view=all")).status).toBe(400);
    expect((await get(listRoute, "/api/venue/events/list?view=past&offset=-1")).status).toBe(400);
    expect((await get(listRoute, "/api/venue/events/list?id=nope")).status).toBe(400);
  });

  it("range: every event on the days asked; too long a range refused", async () => {
    const res = await get(rangeRoute, "/api/venue/events/range?from=2099-06-01&to=2099-06-30");
    expect((await res.json()).events.map((e: { id: string }) => e.id)).toEqual([anaId]);
    expect((await get(rangeRoute, "/api/venue/events/range?from=2099-01-01&to=2099-12-31")).status).toBe(400);
    expect((await get(rangeRoute, "/api/venue/events/range?from=2099-06-30&to=2099-06-01")).status).toBe(400);
  });

  it("counts", async () => {
    const { counts } = await (await get(countsRoute, "/api/venue/events/counts")).json();
    expect(counts.total).toBe(TOTAL);
  });

  it("event search: the phone only with a manager login", async () => {
    const staff = await (await get(searchRoute, "/api/venue/events/search?q=070123456")).json();
    expect(staff).toMatchObject({ hits: [], phoneSkipped: true });
    const manager = await (await get(searchRoute, "/api/venue/events/search?q=070123456", managerToken)).json();
    expect(manager.hits.map((h: { id: string }) => h.id)).toEqual([anaId]);
    expect(manager.phoneSkipped).toBe(false);
    expect((await get(searchRoute, `/api/venue/events/search?q=${"а".repeat(200)}`)).status).toBe(400);
  });

  it("reservation search", async () => {
    const body = await (await get(reservationSearchRoute, `/api/venue/reservations/search?q=${encodeURIComponent("+389 70 999 888")}`)).json();
    expect(body.hits.map((h: { id: string }) => h.id)).toEqual([reservationId]);
  });

  it("private details: only the events asked for", async () => {
    const res = await get(privateRoute, `/api/venue/events/private?ids=${anaId}`, managerToken);
    expect((await res.json()).events).toEqual([expect.objectContaining({ id: anaId, contact_phone: "070 123 456" })]);
    expect((await get(privateRoute, "/api/venue/events/private?ids=nope", managerToken)).status).toBe(400);
    // Without ids, every event — every page of them.
    expect(await listEventPrivateDetails(venueId, admin)).toHaveLength(TOTAL);
  }, 60_000);
});
