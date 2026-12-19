// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import * as events from "@/lib/venue/events";
import { USERNAME_TAKEN } from "@/lib/venue/credentials";
import { PAID_BELOW_DEPOSIT_ERROR } from "@/lib/venue/event-finance";
import { RSVP_DEADLINE_AFTER_EVENT_ERROR } from "@/lib/rsvp-deadline";

vi.mock("@/lib/log", async (orig) => ({ ...(await orig<object>()), log: vi.fn() }));

// Pins what lib/venue/events does today (exports, database calls and their
// order, thrown errors), so a split of the file can be shown to change none of
// it. The database is a recording fake: it returns what `reply` says for each
// finished query and keeps every call with its chained steps.

type Step = [string, ...unknown[]];
type Call = { target: string; steps: Step[] };
type Reply = { data?: unknown; error?: unknown };

function fakeClient(reply: (call: Call) => Reply, auth?: { getUser: () => Promise<unknown> }) {
  const calls: Call[] = [];
  const builder = (call: Call) => {
    const proxy: unknown = new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === "then") return (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null, ...reply(call) });
          return (...args: unknown[]) => {
            call.steps.push([prop, ...args]);
            return proxy;
          };
        },
      },
    );
    return proxy;
  };
  const client = {
    from: (table: string) => {
      const call: Call = { target: `from:${table}`, steps: [] };
      calls.push(call);
      return builder(call);
    },
    rpc: (name: string, args: unknown) => {
      const call: Call = { target: `rpc:${name}`, steps: [["args", args]] };
      calls.push(call);
      return builder(call);
    },
    auth,
  };
  return { client: client as never, calls };
}

const targets = (calls: Call[]) => calls.map((c) => c.target);

describe("lib/venue/events: the public surface", () => {
  it("exports exactly these runtime names", () => {
    expect(Object.keys(events).sort()).toEqual([
      "EVENT_PRIVATE_COLUMNS",
      "EventNotFoundError",
      "PastEventError",
      "assertEventNotEnded",
      "countEventsByDate",
      "createEvent",
      "deleteEvent",
      "getEventById",
      "getEventCounts",
      "getEventDetail",
      "isVenueStaffForEvent",
      "listEventPrivateDetails",
      "listEventsInRange",
      "listEventsPage",
      "listEventsWithDetails",
      "listFullyBookedDatesByRoom",
      "updateEvent",
      "updateEventContactInfo",
      "updateEventFinance",
      "updateEventStatus",
      "validateNewEventOrganizers",
      "withoutPrivateDetails",
    ]);
  });

  it("keeps the private column list and the staff view of an event", () => {
    expect(events.EVENT_PRIVATE_COLUMNS).toBe(
      "contact_email, contact_email_2, contact_phone, total_price, deposit_paid, amount_paid, price_per_guest, contracted_guests",
    );
    const full = { id: "e1", couple_names: "A", contact_email: "a@b.mk", contact_email_2: "c@d.mk", contact_phone: "070", total_price: 1, deposit_paid: 2, amount_paid: 3, price_per_guest: 4, contracted_guests: 5, confirmed_people: 6, confirmed_no_meal: 7 };
    expect(events.withoutPrivateDetails(full as never)).toEqual({
      id: "e1",
      couple_names: "A",
      contact_email: null,
      contact_email_2: null,
      contact_phone: null,
      total_price: null,
      deposit_paid: null,
      amount_paid: null,
      price_per_guest: null,
      contracted_guests: null,
      confirmed_people: null,
      confirmed_no_meal: null,
    });
  });

  it("has two error classes with their messages, caught by instanceof", () => {
    const missing = new events.EventNotFoundError();
    const past = new events.PastEventError();
    expect(missing).toBeInstanceOf(Error);
    expect(missing).toBeInstanceOf(events.EventNotFoundError);
    expect(missing.message).toBe("Настанот не е пронајден.");
    expect(past).toBeInstanceOf(Error);
    expect(past).toBeInstanceOf(events.PastEventError);
    expect(past).not.toBeInstanceOf(events.EventNotFoundError);
    expect(past.message).toBe("Настанот заврши. Податоците за планирање повеќе не се менуваат; статусот и финансиите остануваат достапни.");
  });
});

describe("lib/venue/events: reads", () => {
  it("listEventPrivateDetails reads the private columns, then the confirmed guests of per-guest events", async () => {
    const { client, calls } = fakeClient((c) => {
      if (c.target === "from:events") {
        return { data: [{ id: "a", price_per_guest: "50" }, { id: "b", price_per_guest: null }, { id: "c" }] };
      }
      return { data: [{ id: "g1", event_id: "a", party_size: 2, no_meal_count: 1 }, { id: "g2", event_id: "a", party_size: 3, no_meal_count: null }] };
    });
    const rows = await events.listEventPrivateDetails("v1", client, ["a", "b", "c"]);
    expect(calls).toEqual([
      {
        target: "from:events",
        steps: [
          ["select", `id, ${events.EVENT_PRIVATE_COLUMNS}`],
          ["eq", "venue_id", "v1"],
          ["in", "id", ["a", "b", "c"]],
          ["order", "id"],
          ["range", 0, 999],
        ],
      },
      {
        target: "from:event_guests",
        steps: [
          ["select", "id, event_id, party_size, no_meal_count"],
          ["in", "event_id", ["a"]],
          ["eq", "rsvp_status", "confirmed"],
          ["order", "id"],
          ["range", 0, 999],
        ],
      },
    ]);
    expect(rows).toEqual([
      { id: "a", price_per_guest: 50, confirmed_people: 5, confirmed_no_meal: 1 },
      { id: "b", price_per_guest: null },
      { id: "c", price_per_guest: null },
    ]);
  });

  it("listEventPrivateDetails without ids reads every event and skips the guests when nobody is priced per guest", async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: "a", price_per_guest: null }] }));
    const rows = await events.listEventPrivateDetails("v1", client);
    expect(calls.map((c) => c.steps.map((s) => s[0]))).toEqual([["select", "eq", "order", "range"]]);
    expect(rows).toEqual([{ id: "a", price_per_guest: null }]);
  });

  it("listEventPrivateDetails throws the database error", async () => {
    const boom = { message: "boom" };
    const { client } = fakeClient(() => ({ error: boom }));
    await expect(events.listEventPrivateDetails("v1", client)).rejects.toBe(boom);
  });

  const DETAIL_COLUMNS =
    "id, couple_names, event_date, start_time, end_time, status, event_type, event_type_label, guest_count_estimate, seating_self_edit_enabled, seating_mode, rsvp_deadline, created_at, event_rooms(room_id), event_showcase_photos(id), event_layout_elements(element_type, table_role, table_types(seats)), event_menu_templates(menu_templates(id, name, event_id, menu_template_items(menu_items(id, name, course, photo_path)))), event_menu_submissions(id, sent_at, sent_by, counts, menu_titles, total, seen_at, seen_by, source, unanswered, allergy_summary, no_meal_count, estimated_counts, estimated_total)";

  const row = {
    id: "e1",
    created_at: "2030-01-01T00:00:00Z",
    couple_names: "Ана и Марко",
    event_date: "2030-05-05",
    start_time: "18:00:00",
    end_time: "23:00:00",
    status: "confirmed",
    event_type: "wedding",
    event_type_label: null,
    guest_count_estimate: 100,
    seating_self_edit_enabled: null,
    seating_mode: "full",
    rsvp_deadline: null,
    event_rooms: [{ room_id: "r1" }],
    event_showcase_photos: [{ id: "p1" }],
    event_layout_elements: [{ element_type: "table", table_role: null, table_types: { seats: 8 } }, { element_type: "table", table_role: null, table_types: [{ seats: 6 }] }],
    event_menu_templates: [
      { menu_templates: { id: "m2", name: "Б", event_id: null, menu_template_items: [{ menu_items: { id: "i1", name: "Супа", course: "starter", photo_path: null } }] } },
      { menu_templates: { id: "m1", name: "А", event_id: "e1", menu_template_items: [] } },
    ],
    event_menu_submissions: [],
    contact_email: "must@not.leak",
  };

  function detailsClient() {
    return fakeClient((c) => {
      if (c.target === "from:events") return { data: [row] };
      if (c.target === "from:venues") return { data: { rsvp_deadline_days: 9 } };
      if (c.target === "rpc:venue_menu_choice_pending") return { data: [{ event_id: "e1", guests: 4 }] };
      if (c.target === "rpc:venue_unseen_change_sections") return { data: [{ event_id: "e1", section: "seating" }] };
      return {};
    });
  }

  it("listEventsWithDetails: query, filters, order, then the venue default, pending menus and unseen marks", async () => {
    const { client, calls } = detailsClient();
    const list = await events.listEventsWithDetails("v1", client, { from: "2030-01-01", to: "2030-12-31", before: "2031-01-01", ids: ["e1"], activeOnly: true, order: "desc" });
    expect(calls).toEqual([
      {
        target: "from:events",
        steps: [
          ["select", DETAIL_COLUMNS],
          ["eq", "venue_id", "v1"],
          ["gte", "event_date", "2030-01-01"],
          ["lte", "event_date", "2030-12-31"],
          ["lt", "event_date", "2031-01-01"],
          ["in", "id", ["e1"]],
          ["neq", "status", "cancelled"],
          ["order", "event_date", { ascending: false }],
          ["order", "start_time", { ascending: false, nullsFirst: true }],
          ["order", "id", { ascending: false }],
          ["order", "sent_at", { ascending: false, referencedTable: "event_menu_submissions" }],
          ["limit", 2, { referencedTable: "event_menu_submissions" }],
          ["range", 0, 999],
        ],
      },
      { target: "from:venues", steps: [["select", "rsvp_deadline_days"], ["eq", "id", "v1"], ["maybeSingle"]] },
      { target: "rpc:venue_menu_choice_pending", steps: [["args", { p_venue_id: "v1" }]] },
      { target: "rpc:venue_unseen_change_sections", steps: [["args", { p_venue_id: "v1" }]] },
    ]);
    expect(list).toEqual([
      {
        id: "e1",
        couple_names: "Ана и Марко",
        event_date: "2030-05-05",
        start_time: "18:00:00",
        end_time: "23:00:00",
        status: "confirmed",
        event_type: "wedding",
        event_type_label: null,
        guest_count_estimate: 100,
        seating_self_edit_enabled: null,
        seating_mode: "full",
        rsvp_deadline: null,
        rsvp_deadline_days: 9,
        created_at: "2030-01-01T00:00:00Z",
        menus: [
          { id: "m1", name: "А", isCustom: true, items: [] },
          { id: "m2", name: "Б", isCustom: false, items: [{ id: "i1", name: "Супа", course: "starter", photo_path: null }] },
        ],
        room_ids: ["r1"],
        hasShowcasePhotos: true,
        seatedCount: 14,
        contact_email: "must@not.leak",
        contact_email_2: null,
        contact_phone: null,
        total_price: null,
        deposit_paid: null,
        amount_paid: null,
        unseenSections: ["seating"],
        menuNumbers: { latest: null, previous: null },
        menuChoicePending: 4,
      },
    ]);
  });

  it("listEventsWithDetails: ascending by default, and the private columns only with includePrivate", async () => {
    const plain = detailsClient();
    await events.listEventsWithDetails("v1", plain.client);
    expect(plain.calls[0].steps).toEqual([
      ["select", DETAIL_COLUMNS],
      ["eq", "venue_id", "v1"],
      ["order", "event_date", { ascending: true }],
      ["order", "start_time", { ascending: true, nullsFirst: false }],
      ["order", "id", { ascending: true }],
      ["order", "sent_at", { ascending: false, referencedTable: "event_menu_submissions" }],
      ["limit", 2, { referencedTable: "event_menu_submissions" }],
      ["range", 0, 999],
    ]);
    const priv = detailsClient();
    await events.listEventsWithDetails("v1", priv.client, { includePrivate: true });
    expect(priv.calls[0].steps[0]).toEqual(["select", `${DETAIL_COLUMNS}, ${events.EVENT_PRIVATE_COLUMNS}`]);
  });

  it("listEventsWithDetails: no events means no further reads", async () => {
    const { client, calls } = fakeClient(() => ({ data: [] }));
    expect(await events.listEventsWithDetails("v1", client)).toEqual([]);
    expect(targets(calls)).toEqual(["from:events"]);
  });

  it("listEventsWithDetails: a failing events read throws it", async () => {
    const boom = { message: "boom" };
    const { client } = fakeClient(() => ({ error: boom }));
    await expect(events.listEventsWithDetails("v1", client)).rejects.toBe(boom);
  });

  it("listEventsInRange and getEventDetail are listEventsWithDetails with a range or an id", async () => {
    const range = detailsClient();
    await events.listEventsInRange("v1", "2030-05-01", "2030-05-31", range.client);
    expect(range.calls[0].steps.slice(0, 4)).toEqual([["select", DETAIL_COLUMNS], ["eq", "venue_id", "v1"], ["gte", "event_date", "2030-05-01"], ["lte", "event_date", "2030-05-31"]]);
    const one = detailsClient();
    expect((await events.getEventDetail("v1", "e1", one.client))?.id).toBe("e1");
    expect(one.calls[0].steps.slice(0, 3)).toEqual([["select", DETAIL_COLUMNS], ["eq", "venue_id", "v1"], ["in", "id", ["e1"]]]);
    const none = fakeClient(() => ({ data: [] }));
    expect(await events.getEventDetail("v1", "e1", none.client)).toBeNull();
  });

  it("listEventsPage reads one extra row, never the private columns, and says whether more follow", async () => {
    const { client, calls } = fakeClient((c) => (c.target === "from:events" ? { data: [row, { ...row, id: "e2" }] } : c.target === "from:venues" ? { data: null } : { data: [] }));
    const page = await events.listEventsPage("v1", { offset: 10, limit: 1, activeOnly: true }, client);
    expect(calls[0].steps).toEqual([
      ["select", DETAIL_COLUMNS],
      ["eq", "venue_id", "v1"],
      ["neq", "status", "cancelled"],
      ["order", "event_date", { ascending: true }],
      ["order", "start_time", { ascending: true, nullsFirst: false }],
      ["order", "id", { ascending: true }],
      ["order", "sent_at", { ascending: false, referencedTable: "event_menu_submissions" }],
      ["limit", 2, { referencedTable: "event_menu_submissions" }],
      ["range", 10, 11],
    ]);
    expect(page.hasMore).toBe(true);
    expect(page.events.map((e) => e.id)).toEqual(["e1"]);
    expect(page.events[0].rsvp_deadline_days).toBe(15);
  });

  it("listEventsPage throws the database error", async () => {
    const boom = { message: "boom" };
    const { client } = fakeClient(() => ({ error: boom }));
    await expect(events.listEventsPage("v1", { offset: 0, limit: 5 }, client)).rejects.toBe(boom);
  });

  it("getEventCounts calls venue_event_counts with the week and month ends and turns strings into numbers", async () => {
    const { client, calls } = fakeClient(() => ({ data: { total: "5", upcoming: 2 } }));
    const counts = await events.getEventCounts("v1", "2030-05-15", client);
    expect(calls).toHaveLength(1);
    expect(calls[0].target).toBe("rpc:venue_event_counts");
    expect(calls[0].steps[0][1]).toMatchObject({ p_venue_id: "v1", p_today: "2030-05-15" });
    expect(Object.keys(calls[0].steps[0][1] as object).sort()).toEqual(["p_month_end", "p_today", "p_venue_id", "p_week_end"]);
    expect(counts).toEqual({ total: 5, upcoming: 2 });
    const boom = { message: "boom" };
    await expect(events.getEventCounts("v1", "2030-05-15", fakeClient(() => ({ error: boom })).client)).rejects.toBe(boom);
  });

  it("getEventById selects the basic columns of one event", async () => {
    const { client, calls } = fakeClient(() => ({ data: { id: "e1" } }));
    expect(await events.getEventById("e1", client)).toEqual({ id: "e1" });
    expect(calls).toEqual([
      {
        target: "from:events",
        steps: [
          ["select", "id, venue_id, couple_names, event_date, start_time, end_time, guest_count_estimate, seating_mode"],
          ["eq", "id", "e1"],
          ["maybeSingle"],
        ],
      },
    ]);
    const boom = { message: "boom" };
    await expect(events.getEventById("e1", fakeClient(() => ({ error: boom })).client)).rejects.toBe(boom);
  });

  it("listFullyBookedDatesByRoom groups the full-mode, non-cancelled dates by room, sorted", async () => {
    const { client, calls } = fakeClient(() => ({
      data: [
        { room_id: "r1", events: { event_date: "2030-05-09" } },
        { room_id: "r1", events: { event_date: "2030-05-02" } },
        { room_id: "r1", events: { event_date: "2030-05-02" } },
        { room_id: "r2", events: { event_date: "2030-05-03" } },
      ],
    }));
    expect(await events.listFullyBookedDatesByRoom(["r1", "r2"], "2030-05-01", "2030-05-31", client)).toEqual({ r1: ["2030-05-02", "2030-05-09"], r2: ["2030-05-03"] });
    expect(calls).toEqual([
      {
        target: "from:event_rooms",
        steps: [
          ["select", "room_id, events!inner(event_date, seating_mode, status)"],
          ["in", "room_id", ["r1", "r2"]],
          ["eq", "events.seating_mode", "full"],
          ["neq", "events.status", "cancelled"],
          ["gte", "events.event_date", "2030-05-01"],
          ["lte", "events.event_date", "2030-05-31"],
        ],
      },
    ]);
    const none = fakeClient(() => ({}));
    expect(await events.listFullyBookedDatesByRoom([], "a", "b", none.client)).toEqual({});
    expect(none.calls).toEqual([]);
  });

  it("countEventsByDate counts the non-cancelled events of each date", async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ event_date: "2030-05-02" }, { event_date: "2030-05-02" }, { event_date: "2030-05-03" }] }));
    expect(await events.countEventsByDate("v1", "2030-05-01", "2030-05-31", client)).toEqual({ "2030-05-02": 2, "2030-05-03": 1 });
    expect(calls).toEqual([
      {
        target: "from:events",
        steps: [["select", "event_date"], ["eq", "venue_id", "v1"], ["neq", "status", "cancelled"], ["gte", "event_date", "2030-05-01"], ["lte", "event_date", "2030-05-31"]],
      },
    ]);
  });

  it("isVenueStaffForEvent follows the caller to their venue and compares it with the event's", async () => {
    const make = (user: unknown, staff: unknown, event: unknown) =>
      fakeClient((c) => (c.target === "from:venue_staff" ? { data: staff } : { data: event }), { getUser: async () => ({ data: { user } }) });
    const ok = make({ id: "u1" }, { venue_id: "v1" }, { venue_id: "v1" });
    expect(await events.isVenueStaffForEvent(ok.client, ok.client, "e1")).toBe(true);
    expect(ok.calls).toEqual([
      { target: "from:venue_staff", steps: [["select", "venue_id"], ["eq", "user_id", "u1"], ["single"]] },
      { target: "from:events", steps: [["select", "venue_id"], ["eq", "id", "e1"], ["single"]] },
    ]);
    const other = make({ id: "u1" }, { venue_id: "v1" }, { venue_id: "v2" });
    expect(await events.isVenueStaffForEvent(other.client, other.client, "e1")).toBe(false);
    const noUser = make(null, null, null);
    expect(await events.isVenueStaffForEvent(noUser.client, noUser.client, "e1")).toBe(false);
    expect(noUser.calls).toEqual([]);
    const noStaff = make({ id: "u1" }, null, null);
    expect(await events.isVenueStaffForEvent(noStaff.client, noStaff.client, "e1")).toBe(false);
    expect(targets(noStaff.calls)).toEqual(["from:venue_staff"]);
    const noEvent = make({ id: "u1" }, { venue_id: "v1" }, null);
    expect(await events.isVenueStaffForEvent(noEvent.client, noEvent.client, "e1")).toBe(false);
  });
});

describe("lib/venue/events: writes", () => {
  const contacts = { contact_email: " a@b.mk ", contact_phone: "070123456", contact_email_2: "" };
  const baseCreate = {
    venue_id: "v1",
    couple_names: "Ана и Марко",
    event_date: "2030-05-05",
    room_ids: ["r1"],
    menu_template_ids: ["m1", "m1"],
    contacts,
    credentials: { username: "ana", password: "pw" },
  };

  it("createEvent checks rooms and menus, calls create_event_full, then writes the label and per-guest price", async () => {
    const { client, calls } = fakeClient((c) => {
      if (c.target === "from:rooms") return { data: [{ id: "r1" }] };
      if (c.target === "from:menu_templates") return { data: [{ id: "m1" }] };
      if (c.target === "rpc:create_event_full") return { data: "new-id" };
      return {};
    });
    const out = await events.createEvent(
      { ...baseCreate, event_type: "other", event_type_label: " Годишнина ", total_price: 10, deposit_paid: 1, price_per_guest: 5, contracted_guests: 2, managerName: "Менаџер", seating_mode: "mini", start_time: "18:00", end_time: "23:00", guest_count_estimate: 50, status: "confirmed" },
      client,
    );
    expect(out).toEqual({ id: "new-id" });
    expect(calls).toEqual([
      { target: "from:rooms", steps: [["select", "id"], ["eq", "venue_id", "v1"], ["in", "id", ["r1"]]] },
      {
        target: "from:menu_templates",
        steps: [["select", "id"], ["eq", "venue_id", "v1"], ["in", "id", ["m1"]], ["is", "archived_at", null], ["is", "event_id", null]],
      },
      {
        target: "rpc:create_event_full",
        steps: [
          [
            "args",
            {
              p_venue_id: "v1",
              p_couple_names: "Ана и Марко",
              p_event_date: "2030-05-05",
              p_start_time: "18:00",
              p_end_time: "23:00",
              p_event_type: "other",
              p_status: "confirmed",
              p_guest_count_estimate: 50,
              p_room_ids: ["r1"],
              p_contact_email: "a@b.mk",
              p_contact_email_2: null,
              p_contact_phone: "070123456",
              p_total_price: 10,
              p_deposit_paid: 1,
              p_username: "ana",
              p_password: "pw",
              p_menu_template_ids: ["m1", "m1"],
              p_manager_name: "Менаџер",
              p_seating_mode: "mini",
              p_room_layouts: null,
            },
          ],
        ],
      },
      { target: "from:events", steps: [["update", { event_type_label: "Годишнина" }], ["eq", "id", "new-id"]] },
      { target: "from:events", steps: [["update", { price_per_guest: 5, contracted_guests: 2 }], ["eq", "id", "new-id"]] },
    ]);
  });

  it("createEvent defaults: no rooms and no menus mean no checks, type other, status preparation, mode full", async () => {
    const { client, calls } = fakeClient(() => ({ data: "new-id" }));
    await events.createEvent({ ...baseCreate, room_ids: [], menu_template_ids: [] }, client);
    expect(targets(calls)).toEqual(["rpc:create_event_full"]);
    expect(calls[0].steps[0][1]).toMatchObject({ p_event_type: "other", p_status: "preparation", p_seating_mode: "full", p_start_time: null, p_end_time: null, p_total_price: null, p_manager_name: null });
  });

  it("createEvent logs a failed label write and still returns the id", async () => {
    const { client, calls } = fakeClient((c) => (c.target === "rpc:create_event_full" ? { data: "new-id" } : c.target === "from:events" ? { error: { message: "x" } } : {}));
    expect(await events.createEvent({ ...baseCreate, room_ids: [], menu_template_ids: [], event_type: "other", event_type_label: "Х" }, client)).toEqual({ id: "new-id" });
    expect(targets(calls)).toEqual(["rpc:create_event_full", "from:events"]);
  });

  it("createEvent refuses, before writing: bad contacts, no login, a foreign room, a foreign menu", async () => {
    const none = fakeClient(() => ({}));
    await expect(events.createEvent({ ...baseCreate, contacts: { contact_email: "", contact_phone: "" } }, none.client)).rejects.toThrow("Внесете email на парот.");
    const { credentials: _credentials, ...noLogin } = baseCreate;
    void _credentials;
    await expect(events.createEvent(noLogin, none.client)).rejects.toThrow("Додадете организатор.");
    expect(none.calls).toEqual([]);

    const rooms = fakeClient(() => ({ data: [] }));
    await expect(events.createEvent(baseCreate, rooms.client)).rejects.toThrow("Една или повеќе сали не припаѓаат на овој локал.");
    expect(targets(rooms.calls)).toEqual(["from:rooms"]);

    const menus = fakeClient((c) => (c.target === "from:rooms" ? { data: [{ id: "r1" }] } : { data: [] }));
    await expect(events.createEvent(baseCreate, menus.client)).rejects.toThrow("Едно или повеќе менија не припаѓаат на овој локал.");
    expect(targets(menus.calls)).toEqual(["from:rooms", "from:menu_templates"]);

    const roomsErr = { message: "rooms boom" };
    await expect(events.createEvent(baseCreate, fakeClient(() => ({ error: roomsErr })).client)).rejects.toBe(roomsErr);
  });

  it("createEvent turns a taken username and a space conflict into their messages", async () => {
    const taken = fakeClient((c) => (c.target === "rpc:create_event_full" ? { error: { code: "23505", message: "dup" } } : {}));
    await expect(events.createEvent({ ...baseCreate, room_ids: [], menu_template_ids: [] }, taken.client)).rejects.toThrow(USERNAME_TAKEN);
    const space = fakeClient((c) => (c.target === "rpc:create_event_full" ? { error: { hint: "space_conflict", message: "Салата е зафатена." } } : {}));
    await expect(events.createEvent({ ...baseCreate, room_ids: [], menu_template_ids: [] }, space.client)).rejects.toThrow("Салата е зафатена.");
    const other = { code: "XX000", message: "other" };
    const rest = fakeClient((c) => (c.target === "rpc:create_event_full" ? { error: other } : {}));
    await expect(events.createEvent({ ...baseCreate, room_ids: [], menu_template_ids: [] }, rest.client)).rejects.toBe(other);
  });

  it("validateNewEventOrganizers refuses none, more than two, bad ones, duplicates and a taken role", async () => {
    const one = (over: object = {}) => ({ full_name: "Ана Петрова", email: "ana@example.com", phone: "070123456", party: "bride" as const, username: "ana.p", password: "Dobra-lozinka-123", ...over });
    await expect(events.validateNewEventOrganizers([])).rejects.toThrow("Додадете организатор.");
    await expect(events.validateNewEventOrganizers([one(), one(), one()])).rejects.toThrow("Најмногу двајца организатори по настан.");
    await expect(events.validateNewEventOrganizers([one({ username: "x" })])).rejects.toThrow("Корисничкото име: 3–60 букви, бројки, точка, цртичка.");
    await expect(events.validateNewEventOrganizers([one(), one({ party: "groom" })])).rejects.toThrow("Двајцата организатори мора да имаат различно корисничко име.");
    await expect(events.validateNewEventOrganizers([one(), one({ username: "marko.p" })])).rejects.toThrow("Оваа улога е веќе зафатена.");
    const ok = await events.validateNewEventOrganizers([one({ party: "" })]);
    expect(ok).toHaveLength(1);
    expect(ok[0].party).toBeNull();
    expect(ok[0].username).toBe("ana.p");
  });

  const update = {
    couple_names: "Ана и Марко",
    event_date: "2030-05-05",
    start_time: "18:00",
    end_time: "23:00",
    status: "confirmed" as const,
    event_type: "other" as const,
    event_type_label: " Годишнина ",
    guest_count_estimate: 80,
    room_ids: ["r1"],
    added_menu_ids: ["m1", "m1"],
    removed_menu_ids: ["m2", "m2"],
    seating_self_edit_enabled: true,
    rsvp_deadline: "2030-05-01",
    table_ids: ["t1"],
  };

  function updateClient(saved: unknown) {
    return fakeClient((c) => {
      if (c.target === "from:events") return { data: { event_date: "2099-01-01", start_time: null, end_time: null } };
      if (c.target === "from:rooms") return { data: [{ id: "r1" }] };
      if (c.target === "from:menu_templates") return { data: [{ id: "m1" }] };
      if (c.target === "rpc:update_event_with_details") return { data: saved };
      return {};
    });
  }

  it("updateEvent: end check, rooms, menus, then one update_event_with_details call", async () => {
    const { client, calls } = updateClient({ found: true, rsvp_deadline: null, old_rsvp_deadline: "2030-04-01" });
    const out = await events.updateEvent("e1", "v1", update, client);
    // The save itself set the deadline, so the database's reset is not reported.
    expect(out).toEqual({ rsvpDeadlineReset: false });
    expect(calls).toEqual([
      { target: "from:events", steps: [["select", "event_date, start_time, end_time"], ["eq", "id", "e1"], ["eq", "venue_id", "v1"], ["maybeSingle"]] },
      { target: "from:rooms", steps: [["select", "id"], ["eq", "venue_id", "v1"], ["in", "id", ["r1"]]] },
      {
        target: "from:menu_templates",
        steps: [["select", "id"], ["eq", "venue_id", "v1"], ["in", "id", ["m1"]], ["is", "archived_at", null], ["or", "event_id.is.null,event_id.eq.e1"]],
      },
      {
        target: "rpc:update_event_with_details",
        steps: [
          [
            "args",
            {
              p_event_id: "e1",
              p_venue_id: "v1",
              p_couple_names: "Ана и Марко",
              p_event_date: "2030-05-05",
              p_start_time: "18:00",
              p_end_time: "23:00",
              p_event_type: "other",
              p_status: "confirmed",
              p_guest_count_estimate: 80,
              p_room_ids: ["r1"],
              p_added_menu_ids: ["m1"],
              p_removed_menu_ids: ["m2"],
              p_table_ids: ["t1"],
              p_seating_self_edit_enabled: true,
              p_event_type_label: "Годишнина",
              p_set_rsvp_deadline: true,
              p_rsvp_deadline: "2030-05-01",
            },
          ],
        ],
      },
    ]);
  });

  it("updateEvent: a deadline the save did not touch is not reported as reset; a left-out one is kept", async () => {
    const { client, calls } = updateClient({ found: true, rsvp_deadline: null, old_rsvp_deadline: "2030-04-01" });
    const { rsvp_deadline: _d, table_ids: _t, room_ids: _r, ...rest } = update;
    void _d; void _t; void _r;
    expect(await events.updateEvent("e1", "v1", { ...rest, room_ids: [], added_menu_ids: [], removed_menu_ids: [] }, client)).toEqual({ rsvpDeadlineReset: true });
    expect(targets(calls)).toEqual(["from:events", "rpc:update_event_with_details"]);
    expect(calls[1].steps[0][1]).toMatchObject({ p_set_rsvp_deadline: false, p_rsvp_deadline: null, p_table_ids: null });
    const typed = updateClient({ found: true, rsvp_deadline: null, old_rsvp_deadline: "2030-04-01" });
    expect(await events.updateEvent("e1", "v1", { ...update, rsvp_deadline: null }, typed.client)).toEqual({ rsvpDeadlineReset: false });
  });

  it("updateEvent refuses, in this order: an ended event, a missing one, a foreign room, a late deadline, a foreign menu, an unsaved row", async () => {
    const ended = fakeClient(() => ({ data: { event_date: "2000-01-01", start_time: "10:00", end_time: "12:00" } }));
    await expect(events.updateEvent("e1", "v1", update, ended.client)).rejects.toBeInstanceOf(events.PastEventError);
    // The second read (T1.3): could it be a wrongly typed date on an event created today?
    expect(targets(ended.calls)).toEqual(["from:events", "from:events"]);
    const missing = fakeClient(() => ({ data: null }));
    await expect(events.updateEvent("e1", "v1", update, missing.client)).rejects.toBeInstanceOf(events.EventNotFoundError);

    const rooms = fakeClient((c) => (c.target === "from:events" ? { data: { event_date: "2099-01-01", start_time: null, end_time: null } } : { data: [] }));
    await expect(events.updateEvent("e1", "v1", update, rooms.client)).rejects.toThrow("Една или повеќе сали не припаѓаат на овој локал.");

    const late = updateClient(null);
    await expect(events.updateEvent("e1", "v1", { ...update, rsvp_deadline: "2030-05-06" }, late.client)).rejects.toThrow(RSVP_DEADLINE_AFTER_EVENT_ERROR);
    expect(targets(late.calls)).toEqual(["from:events", "from:rooms"]);

    const menus = fakeClient((c) => (c.target === "from:events" ? { data: { event_date: "2099-01-01", start_time: null, end_time: null } } : c.target === "from:rooms" ? { data: [{ id: "r1" }] } : { data: [] }));
    await expect(events.updateEvent("e1", "v1", update, menus.client)).rejects.toThrow("Едно или повеќе менија не припаѓаат на овој локал.");

    const unsaved = updateClient({ found: false });
    await expect(events.updateEvent("e1", "v1", update, unsaved.client)).rejects.toBeInstanceOf(events.EventNotFoundError);
    const space = fakeClient((c) => (c.target === "rpc:update_event_with_details" ? { error: { hint: "space_conflict", message: "Нема место." } } : c.target === "from:events" ? { data: { event_date: "2099-01-01", start_time: null, end_time: null } } : { data: [{ id: "r1" }] }));
    await expect(events.updateEvent("e1", "v1", { ...update, added_menu_ids: [] }, space.client)).rejects.toThrow("Нема место.");
  });

  it("assertEventNotEnded reads the event of the venue and compares its end with now", async () => {
    const { client, calls } = fakeClient(() => ({ data: { event_date: "2030-05-05", start_time: "18:00", end_time: "23:00" } }));
    await expect(events.assertEventNotEnded("e1", "v1", client, new Date("2030-05-05T12:00:00Z"))).resolves.toBeUndefined();
    await expect(events.assertEventNotEnded("e1", "v1", client, new Date("2030-05-06T12:00:00Z"))).rejects.toBeInstanceOf(events.PastEventError);
    expect(calls[0]).toEqual({ target: "from:events", steps: [["select", "event_date, start_time, end_time"], ["eq", "id", "e1"], ["eq", "venue_id", "v1"], ["maybeSingle"]] });
    const boom = { message: "boom" };
    await expect(events.assertEventNotEnded("e1", "v1", fakeClient(() => ({ error: boom })).client)).rejects.toBe(boom);
  });

  it("updateEventStatus updates only the status of the venue's event", async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: "e1" }] }));
    await events.updateEventStatus("e1", "v1", "cancelled", client);
    expect(calls).toEqual([{ target: "from:events", steps: [["update", { status: "cancelled" }], ["eq", "id", "e1"], ["eq", "venue_id", "v1"], ["select", "id"]] }]);
    await expect(events.updateEventStatus("e1", "v1", "cancelled", fakeClient(() => ({ data: [] })).client)).rejects.toBeInstanceOf(events.EventNotFoundError);
    await expect(events.updateEventStatus("e1", "v1", "cancelled", fakeClient(() => ({ data: null })).client)).rejects.toBeInstanceOf(events.EventNotFoundError);
    await expect(events.updateEventStatus("e1", "v1", "confirmed", fakeClient(() => ({ error: { hint: "space_conflict", message: "Нема место." } })).client)).rejects.toThrow("Нема место.");
    const boom = { message: "boom" };
    await expect(events.updateEventStatus("e1", "v1", "confirmed", fakeClient(() => ({ error: boom })).client)).rejects.toBe(boom);
  });

  it("deleteEvent calls delete_event_as_manager and says not found for a falsy answer", async () => {
    const { client, calls } = fakeClient(() => ({ data: true }));
    await events.deleteEvent("e1", "v1", client, "Менаџер");
    await events.deleteEvent("e1", "v1", client);
    expect(calls).toEqual([
      { target: "rpc:delete_event_as_manager", steps: [["args", { p_event_id: "e1", p_venue_id: "v1", p_manager_name: "Менаџер" }]] },
      { target: "rpc:delete_event_as_manager", steps: [["args", { p_event_id: "e1", p_venue_id: "v1", p_manager_name: null }]] },
    ]);
    await expect(events.deleteEvent("e1", "v1", fakeClient(() => ({ data: false })).client)).rejects.toBeInstanceOf(events.EventNotFoundError);
    const boom = { message: "boom" };
    await expect(events.deleteEvent("e1", "v1", fakeClient(() => ({ error: boom })).client)).rejects.toBe(boom);
  });

  it("updateEventContactInfo validates, then updates the trimmed contacts", async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: "e1" }] }));
    await events.updateEventContactInfo("e1", "v1", { contact_email: " a@b.mk ", contact_email_2: null, contact_phone: "070123456" }, client);
    expect(calls).toEqual([
      {
        target: "from:events",
        steps: [["update", { contact_email: "a@b.mk", contact_phone: "070123456", contact_email_2: null }], ["eq", "id", "e1"], ["eq", "venue_id", "v1"], ["select", "id"]],
      },
    ]);
    const none = fakeClient(() => ({ data: [] }));
    await expect(events.updateEventContactInfo("e1", "v1", { contact_email: "", contact_email_2: null, contact_phone: "" }, none.client)).rejects.toThrow("Внесете email на парот.");
    expect(none.calls).toEqual([]);
    await expect(events.updateEventContactInfo("e1", "v1", { contact_email: "a@b.mk", contact_email_2: null, contact_phone: "070123456" }, none.client)).rejects.toBeInstanceOf(events.EventNotFoundError);
  });

  it("updateEventFinance writes the input as given and maps the deposit constraint to its message", async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: "e1" }] }));
    await events.updateEventFinance("e1", "v1", { total_price: 10, deposit_paid: 2, amount_paid: null }, client);
    expect(calls).toEqual([{ target: "from:events", steps: [["update", { total_price: 10, deposit_paid: 2, amount_paid: null }], ["eq", "id", "e1"], ["eq", "venue_id", "v1"], ["select", "id"]] }]);
    const covers = fakeClient(() => ({ error: { code: "23514", message: 'violates check constraint "events_paid_covers_deposit"' } }));
    await expect(events.updateEventFinance("e1", "v1", { total_price: 1, deposit_paid: 2 }, covers.client)).rejects.toThrow(PAID_BELOW_DEPOSIT_ERROR);
    const other = { code: "23514", message: "other check" };
    await expect(events.updateEventFinance("e1", "v1", { total_price: 1, deposit_paid: 2 }, fakeClient(() => ({ error: other })).client)).rejects.toBe(other);
    await expect(events.updateEventFinance("e1", "v1", { total_price: 1, deposit_paid: 2 }, fakeClient(() => ({ data: [] })).client)).rejects.toBeInstanceOf(events.EventNotFoundError);
  });
});
