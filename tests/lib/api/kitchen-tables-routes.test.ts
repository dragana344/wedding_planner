// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The restaurant's table-by-table routes: any staff of the event's venue,
// nothing for anyone else, and nothing in the output that names a guest.
// The database answers are mocked (with names planted in them); the real read
// code runs. tests/supabase covers the real database (0210/0212).

const state = vi.hoisted(() => ({ venueId: "v1" as string | null, eventFound: true }));
vi.mock("@/lib/venue/current-venue", () => ({ getCurrentVenueId: async () => state.venueId }));
vi.mock("@/lib/venue/manager-guard", () => ({ requireManagerElevation: async () => null }));
vi.mock("@/lib/supabase/service-role", () => ({
  createServiceRoleClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.eventFound ? { id: "e1" } : null, error: null }) }) }) }) }),
  }),
}));

// Names a leaky upstream would carry. They are placed in the mocked database
// answers (extra columns of the seat rows, name-like fields everywhere), so the
// "no name in the output" checks below can actually fail.
const SENTINEL = "SENTINEL_Сентинелова_Гостинка";
const GUEST_ID = "99999999-9999-4999-8999-999999999999";

const SEAT_ROWS = [
  { room_id: "r1", element_id: "t1", seat_number: 1, status: "menu", menu_template_id: "m1", menu_name: "Месо", party_group: null, party_menus: null, allergy_note: "без глутен", guest_name: SENTINEL, full_name: SENTINEL, guest_id: GUEST_ID },
  { room_id: "r1", element_id: "t1", seat_number: 2, status: "no_meal", menu_template_id: null, menu_name: null, party_group: null, party_menus: null, allergy_note: null, display_name: SENTINEL },
  { room_id: "r1", element_id: "t1", seat_number: 3, status: "mixed", menu_template_id: null, menu_name: null, party_group: 1, party_menus: [{ menu_template_id: "m1", menu_name: "Месо", count: 1, no_meal: false, guest_name: SENTINEL }, { menu_template_id: "m2", menu_name: "Посно", count: 1, no_meal: false }], allergy_note: null },
];
const upstream = vi.hoisted(() => ({ calls: [] as string[] }));
function fakeStaffClient() {
  const chain = (result: unknown): unknown => {
    const c: unknown = new Proxy(
      {},
      { get: (_t, k) => (k === "then" ? (res: (v: unknown) => unknown) => res(result) : k === "single" ? () => Promise.resolve(result) : () => c) },
    );
    return c;
  };
  return {
    rpc: (fn: string) => {
      upstream.calls.push(fn);
      if (fn === "event_kitchen_seats") return chain({ data: SEAT_ROWS, error: null });
      if (fn === "event_kitchen_allergies") return chain({ data: [{ allergy_text: "без глутен", total_count: 2, unseated_count: 1 }], error: null });
      if (fn === "event_room_tables_for_staff") return chain({ data: [{ element_id: "t1", label: null, ord: 1, capacity: 8 }], error: null });
      return chain({ data: null, error: { message: `unexpected rpc ${fn}` } });
    },
    from: (table: string) => {
      upstream.calls.push(`from:${table}`);
      if (table === "events") {
        return chain({ data: { couple_names: "Ана и Марко", event_date: "2030-06-01", start_time: "19:00:00", event_rooms: [{ room_id: "r1", rooms: { id: "r1", name: "Сала" } }] }, error: null });
      }
      return chain({ data: [], error: null });
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => fakeStaffClient() }));

const rendered = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("@/lib/venue/kitchen-tables-pdf", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/venue/kitchen-tables-pdf")>();
  return {
    ...mod,
    renderKitchenTablesPdf: async (data: Parameters<typeof mod.renderKitchenTablesPdf>[0]) => {
      rendered.data = data;
      return mod.renderKitchenTablesPdf(data);
    },
  };
});

/** The check used on every output below: does it carry any name or guest id? */
const leaks = (text: string) => text.includes("SENTINEL_") || text.includes(GUEST_ID);

const { GET: tablesRoute } = await import("@/app/api/venue/events/[eventId]/kitchen-tables/route");
const { GET: pdfRoute } = await import("@/app/api/venue/events/[eventId]/kitchen-tables/pdf/route");

const EVENT = "11111111-1111-4111-8111-111111111111";
const call = (route: typeof tablesRoute, id = EVENT) => route(new NextRequest(`http://localhost/api/venue/events/${id}/kitchen-tables`), { params: { eventId: id } });

beforeEach(() => {
  state.venueId = "v1";
  state.eventFound = true;
  upstream.calls.length = 0;
  rendered.data = null;
});

describe.each([
  ["JSON", tablesRoute],
  ["PDF", pdfRoute],
] as const)("kitchen-tables %s route access", (_name, route) => {
  it("401 without a venue session, reading nothing", async () => {
    state.venueId = null;
    expect((await call(route)).status).toBe(401);
    expect(upstream.calls).toEqual([]);
  });

  it("404 for an event that is not this venue's, reading nothing", async () => {
    state.eventFound = false;
    expect((await call(route)).status).toBe(404);
    expect(upstream.calls).toEqual([]);
  });

  it("400 for a malformed event id", async () => {
    expect((await call(route, "not-a-uuid")).status).toBe(400);
  });
});

describe("kitchen-tables JSON route", () => {
  it("the mocked upstream really carries the names (so the checks below are not vacuous)", () => {
    expect(leaks(JSON.stringify(SEAT_ROWS))).toBe(true);
    expect(leaks(JSON.stringify({ ok: "nothing here" }))).toBe(false);
  });

  it("returns the nameless view built from the database's rows, private and uncached", async () => {
    const res = await call(tablesRoute);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.view.tables[0].seats).toHaveLength(3);
    expect(body.view.tables[0].allergies).toEqual([{ text: "без глутен", count: 1 }]);
    expect(body.view.totals.allergies).toEqual([{ text: "без глутен", count: 2 }]);
    expect(body.view.totals.unseatedAllergies).toEqual([{ text: "без глутен", count: 1 }]);
    expect(leaks(JSON.stringify(body))).toBe(false);
    expect(upstream.calls).toContain("event_kitchen_seats");
    expect(upstream.calls).toContain("event_kitchen_allergies");
  });
});

describe("kitchen-tables PDF route", () => {
  it("serves a PDF attachment with an ASCII-safe name, private and uncached, built from nameless data", async () => {
    const res = await call(pdfRoute);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="kujna-po-masa.pdf"');
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    // The PDF's text streams are compressed and font-encoded, so the data handed to the renderer is what is checked
    // (the text of the rendered tree is checked in tests/components/venue/print/KitchenTablesPdf.test.tsx).
    expect(rendered.data).not.toBeNull();
    expect(leaks(JSON.stringify(rendered.data))).toBe(false);
    expect(leaks(JSON.stringify({ any: SENTINEL }))).toBe(true);
  }, 30_000);

  it("renders when nobody is seated", async () => {
    const original = SEAT_ROWS.splice(0, SEAT_ROWS.length);
    try {
      const res = await call(pdfRoute);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    } finally {
      SEAT_ROWS.push(...original);
    }
  }, 30_000);
});
