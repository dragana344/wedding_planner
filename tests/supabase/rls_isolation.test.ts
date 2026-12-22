// tests/supabase/rls_isolation.test.ts
//
// TEST-003: venue RLS isolation across every table the venue panel reads and
// writes from the browser as `authenticated` (the STAFF_TABLES of
// rls_guard.test.ts). Two venues, each with its own staff user, each with a
// full set of rows. Signed in as staff A with the anon key (so RLS applies):
//
//   - select never returns one of venue B's rows,
//   - update / delete of venue B's rows affect nothing (checked by re-reading
//     with the service-role client),
//   - insert of a row that belongs to venue B (or mixes A and B parents) is
//     refused with 42501,
//   - staff A cannot move one of its own rows into venue B,
//   - staff A CAN read every own table and write a representative subset,
//     so the denials above are not vacuous,
//   - the anon role (no session) can do nothing at all,
//   - the SECURITY DEFINER functions staff may call, which run past RLS, tell
//     it nothing about venue B and change nothing there.
//
// A table added to STAFF_TABLES, or a SECURITY DEFINER function granted to
// `authenticated`, without a case here fails the coverage tests.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

const RUN = `rlsiso-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PASSWORD = "rls-isolation-password-123";

type Row = Record<string, unknown>;
type Key = Record<string, string>;

interface VenueFixture {
  venueId: string;
  userId: string;
  email: string;
  roomId: string;
  room2Id: string;
  tableTypeId: string;
  menuTemplateId: string;
  menuItemId: string;
  eventId: string;
  showcasePhotoId: string;
  fixedElementId: string;
  roomLayoutElementId: string;
  roomLayoutPresetId: string;
  eventLayoutElementId: string;
  seatAssignmentId: string;
  reservationId: string;
  menuSubmissionId: string;
  username: string;
}

let A: VenueFixture;
let B: VenueFixture;
let staffA: SupabaseClient;
let anon: SupabaseClient;
const strayVenueIds: string[] = [];

async function one<T extends Row>(table: string, values: Row): Promise<T> {
  const { data, error } = await admin.from(table).insert(values).select().single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data as T;
}

async function createVenueFixture(tag: "A" | "B"): Promise<VenueFixture> {
  const email = `${RUN}-staff-${tag.toLowerCase()}@test.local`;
  const venue = await one<{ id: string }>("venues", { name: `${RUN} Venue ${tag}` });
  const { data: user, error: userError } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (userError) throw userError;
  const userId = user.user!.id;
  await one("venue_staff", { user_id: userId, venue_id: venue.id });

  const room = await one<{ id: string }>("rooms", { venue_id: venue.id, name: `${RUN} Room ${tag}` });
  const room2 = await one<{ id: string }>("rooms", { venue_id: venue.id, name: `${RUN} Room ${tag}2` });
  const tableType = await one<{ id: string }>("table_types", {
    room_id: room.id,
    name: `${RUN} Round ${tag}`,
    shape: "round",
    seats: 10,
    width_cm: 180,
    length_cm: 180,
    quantity: 5,
  });
  const template = await one<{ id: string }>("menu_templates", { venue_id: venue.id, name: `${RUN} Menu ${tag}` });
  const item = await one<{ id: string }>("menu_items", {
    venue_id: venue.id,
    course: "main",
    name: `${RUN} Dish ${tag}`,
    tiers: ["special"],
  });
  await one("menu_template_items", { menu_template_id: template.id, menu_item_id: item.id });
  const event = await one<{ id: string }>("events", {
    venue_id: venue.id,
    couple_names: `${RUN} Couple ${tag}`,
    event_date: "2027-07-01",
  });
  await one("event_rooms", { event_id: event.id, room_id: room.id });
  await one("event_menu_templates", { event_id: event.id, menu_template_id: template.id });
  const username = `${RUN}-${tag.toLowerCase()}`;
  await one("event_credentials", { event_id: event.id, username, password_hash: "never-signs-in" });
  const photo = await one<{ id: string }>("event_showcase_photos", {
    event_id: event.id,
    photo_path: `${RUN}/${tag}.jpg`,
  });
  const submission = await one<{ id: string }>("event_menu_submissions", {
    event_id: event.id,
    sent_by: `${RUN} sender`,
    counts: {},
    menu_titles: {},
    total: 0,
  });
  const fixed = await one<{ id: string }>("room_fixed_elements", {
    room_id: room.id,
    element_type: "pillar",
    x_cm: 10,
    y_cm: 10,
    width_cm: 40,
    height_cm: 40,
  });
  const roomLayout = await one<{ id: string }>("room_layout_elements", {
    room_id: room.id,
    element_type: "table",
    table_type_id: tableType.id,
    x_cm: 200,
    y_cm: 200,
    width_cm: 180,
    length_cm: 180,
  });
  const eventLayout = await one<{ id: string }>("event_layout_elements", {
    event_id: event.id,
    room_id: room.id,
    element_type: "table",
    table_type_id: tableType.id,
    x_cm: 200,
    y_cm: 200,
    width_cm: 180,
    length_cm: 180,
  });
  const preset = await one<{ id: string }>("room_layout_presets", {
    room_id: room.id,
    name: `${RUN} Preset ${tag}`,
    snapshot: { fixed: [], elements: [] },
  });
  const seatAssignment = await one<{ id: string }>("event_seat_assignments", {
    event_id: event.id,
    room_id: room.id,
    layout_element_id: eventLayout.id,
    seat_number: 1,
    guest_name: `${RUN} Seated ${tag}`,
  });
  const reservation = await one<{ id: string }>("reservations", {
    venue_id: venue.id,
    room_id: room.id,
    guest_name: `${RUN} Guest ${tag}`,
    phone: "070000000",
    date: "2027-07-02",
    start_time: "19:00",
    party_size: 4,
  });
  await one("reservation_tables", { reservation_id: reservation.id, layout_element_id: roomLayout.id });

  return {
    venueId: venue.id,
    userId,
    email,
    roomId: room.id,
    room2Id: room2.id,
    tableTypeId: tableType.id,
    menuTemplateId: template.id,
    menuItemId: item.id,
    eventId: event.id,
    showcasePhotoId: photo.id,
    fixedElementId: fixed.id,
    roomLayoutElementId: roomLayout.id,
    roomLayoutPresetId: preset.id,
    eventLayoutElementId: eventLayout.id,
    seatAssignmentId: seatAssignment.id,
    reservationId: reservation.id,
    menuSubmissionId: submission.id,
    username,
  };
}

/**
 * One case per STAFF table. `key` picks the fixture's single row; `update` is
 * a harmless change; `inserts` are rows that belong to (or reach into) the
 * other venue and must be refused.
 */
interface TableCase {
  table: string;
  key: (f: VenueFixture) => Key;
  update: (own: VenueFixture) => Row;
  inserts: (own: VenueFixture, other: VenueFixture) => Row[];
  /** What staff may select, when narrowed by column grant (default "*"). */
  columns?: string;
}

const CASES: TableCase[] = [
  {
    table: "venues",
    // layout_lock_password_hash is not readable by staff (0237).
    columns: "id, name",
    key: (f) => ({ id: f.venueId }),
    update: () => ({ name: "hijacked" }),
    // No insert policy: nobody but service role creates venues.
    inserts: () => [{ name: `${RUN} stray venue` }],
  },
  {
    table: "venue_staff",
    key: (f) => ({ user_id: f.userId }),
    update: (own) => ({ venue_id: own.venueId }),
    // Assignment is service-role only; staff A cannot attach itself to B.
    inserts: (own, other) => [{ user_id: own.userId, venue_id: other.venueId }],
  },
  {
    table: "rooms",
    key: (f) => ({ id: f.roomId }),
    update: () => ({ name: "hijacked" }),
    inserts: (_own, other) => [{ venue_id: other.venueId, name: "stray" }],
  },
  {
    table: "table_types",
    key: (f) => ({ id: f.tableTypeId }),
    update: () => ({ name: "hijacked" }),
    inserts: (_own, other) => [
      { room_id: other.roomId, name: "stray", shape: "round", seats: 8, width_cm: 150, length_cm: 150, quantity: 1 },
    ],
  },
  {
    table: "menu_templates",
    key: (f) => ({ id: f.menuTemplateId }),
    update: () => ({ name: "hijacked" }),
    inserts: (_own, other) => [{ venue_id: other.venueId, name: "stray" }],
  },
  {
    table: "menu_items",
    key: (f) => ({ id: f.menuItemId }),
    update: () => ({ name: "hijacked" }),
    inserts: (_own, other) => [{ venue_id: other.venueId, course: "main", name: "stray", tiers: ["special"] }],
  },
  {
    table: "menu_template_items",
    key: (f) => ({ menu_template_id: f.menuTemplateId, menu_item_id: f.menuItemId }),
    update: (own) => ({ menu_item_id: own.menuItemId }),
    inserts: (own, other) => [
      { menu_template_id: other.menuTemplateId, menu_item_id: other.menuItemId },
      // Own template, other venue's dish.
      { menu_template_id: own.menuTemplateId, menu_item_id: other.menuItemId },
      // Other venue's template, own dish.
      { menu_template_id: other.menuTemplateId, menu_item_id: own.menuItemId },
    ],
  },
  {
    table: "events",
    key: (f) => ({ id: f.eventId }),
    update: () => ({ couple_names: "hijacked", total_price: 1 }),
    inserts: (_own, other) => [{ venue_id: other.venueId, couple_names: "stray", event_date: "2027-01-01" }],
    // 0117: contacts and money are withheld from staff by column grant.
    columns: "id, venue_id, couple_names, event_date",
  },
  {
    table: "event_rooms",
    key: (f) => ({ event_id: f.eventId, room_id: f.roomId }),
    update: () => ({ layout_initialized_at: new Date().toISOString() }),
    inserts: (own, other) => [
      { event_id: other.eventId, room_id: other.room2Id },
      // Own event, other venue's room.
      { event_id: own.eventId, room_id: other.room2Id },
      // Other venue's event, own room.
      { event_id: other.eventId, room_id: own.room2Id },
    ],
  },
  {
    table: "event_menu_templates",
    key: (f) => ({ event_id: f.eventId, menu_template_id: f.menuTemplateId }),
    update: (own) => ({ menu_template_id: own.menuTemplateId }),
    inserts: (own, other) => [
      { event_id: other.eventId, menu_template_id: other.menuTemplateId },
      // Own event, other venue's menu.
      { event_id: own.eventId, menu_template_id: other.menuTemplateId },
      // Other venue's event, own menu.
      { event_id: other.eventId, menu_template_id: own.menuTemplateId },
    ],
  },
  {
    // 0119: staff read their venue's submissions; only the service role writes.
    table: "event_menu_submissions",
    // 0210: staff may not read allergy_notes (guest names), so no select("*").
    columns: "id, event_id, sent_by",
    key: (f) => ({ id: f.menuSubmissionId }),
    update: () => ({ seen_by: "hijacked" }),
    inserts: (_own, other) => [{ event_id: other.eventId, sent_by: "stray", counts: {}, menu_titles: {}, total: 0 }],
  },
  {
    table: "event_showcase_photos",
    key: (f) => ({ id: f.showcasePhotoId }),
    update: () => ({ photo_path: "hijacked.jpg" }),
    inserts: (_own, other) => [{ event_id: other.eventId, photo_path: "stray.jpg" }],
  },
  {
    table: "room_fixed_elements",
    key: (f) => ({ id: f.fixedElementId }),
    update: () => ({ label: "hijacked" }),
    inserts: (_own, other) => [
      { room_id: other.roomId, element_type: "wall", x_cm: 0, y_cm: 0, width_cm: 10, height_cm: 10 },
    ],
  },
  {
    table: "room_layout_elements",
    key: (f) => ({ id: f.roomLayoutElementId }),
    update: () => ({ label: "hijacked" }),
    inserts: (_own, other) => [
      { room_id: other.roomId, element_type: "stage", x_cm: 0, y_cm: 0, width_cm: 100, length_cm: 100 },
    ],
  },
  {
    table: "room_layout_presets",
    key: (f) => ({ id: f.roomLayoutPresetId }),
    update: () => ({ name: "hijacked" }),
    inserts: (_own, other) => [{ room_id: other.roomId, name: `${RUN} stray preset`, snapshot: { fixed: [], elements: [] } }],
  },
  {
    table: "event_layout_elements",
    key: (f) => ({ id: f.eventLayoutElementId }),
    update: () => ({ label: "hijacked" }),
    inserts: (_own, other) => [
      {
        event_id: other.eventId,
        room_id: other.roomId,
        element_type: "stage",
        x_cm: 0,
        y_cm: 0,
        width_cm: 100,
        length_cm: 100,
      },
    ],
  },
  {
    table: "event_seat_assignments",
    // 0210: staff may not read guest_name / guest_id, so no select("*").
    columns: "id, event_id, room_id, layout_element_id, seat_number",
    key: (f) => ({ id: f.seatAssignmentId }),
    update: () => ({ guest_name: "hijacked" }),
    inserts: (own, other) => [
      { event_id: other.eventId, room_id: other.roomId, layout_element_id: other.eventLayoutElementId, seat_number: 2, guest_name: "stray" },
      // Own event, other venue's table.
      { event_id: own.eventId, room_id: own.roomId, layout_element_id: other.eventLayoutElementId, seat_number: 2, guest_name: "stray" },
    ],
  },
  {
    table: "reservations",
    key: (f) => ({ id: f.reservationId }),
    update: () => ({ note: "hijacked", party_size: 99 }),
    inserts: (own, other) => [
      {
        venue_id: other.venueId,
        room_id: other.roomId,
        guest_name: "stray",
        phone: "1",
        date: "2027-01-01",
        start_time: "12:00",
        party_size: 2,
      },
      // Own venue id, other venue's room.
      {
        venue_id: own.venueId,
        room_id: other.roomId,
        guest_name: "stray",
        phone: "1",
        date: "2027-01-01",
        start_time: "12:00",
        party_size: 2,
      },
    ],
  },
  {
    table: "reservation_tables",
    key: (f) => ({ reservation_id: f.reservationId, layout_element_id: f.roomLayoutElementId }),
    update: (own) => ({ layout_element_id: own.roomLayoutElementId }),
    inserts: (own, other) => [
      { reservation_id: other.reservationId, layout_element_id: other.roomLayoutElementId },
      // Own reservation, other venue's table.
      { reservation_id: own.reservationId, layout_element_id: other.roomLayoutElementId },
    ],
  },
];

/**
 * The SECURITY DEFINER functions staff may call, by signature (an overload
 * needs its own case). Supabase's advisor warns about the same ones
 * (authenticated_security_definer_function_executable): they run past RLS, so
 * each has to check the caller itself. These refuse another venue with 42501.
 */
const REFUSING: { signature: string; args: (f: VenueFixture) => Row }[] = [
  { signature: "effective_features(uuid,uuid)", args: (f) => ({ p_venue_id: f.venueId, p_event_id: f.eventId }) },
  { signature: "event_kitchen_allergies(uuid)", args: (f) => ({ p_event_id: f.eventId }) },
  { signature: "event_kitchen_seats(uuid)", args: (f) => ({ p_event_id: f.eventId }) },
  { signature: "event_layout_history_state(uuid,uuid)", args: (f) => ({ p_event_id: f.eventId, p_room_id: f.roomId }) },
  { signature: "event_room_tables_for_staff(uuid,uuid)", args: (f) => ({ p_event_id: f.eventId, p_room_id: f.roomId }) },
  { signature: "event_seat_guest_flags(uuid)", args: (f) => ({ p_event_id: f.eventId }) },
  { signature: "event_seat_list(uuid,uuid)", args: (f) => ({ p_event_id: f.eventId, p_room_id: f.roomId }) },
  { signature: "seats_affected_by_table_type(uuid,integer)", args: (f) => ({ p_table_type_id: f.tableTypeId, p_seats: null }) },
  { signature: "venue_menu_choice_pending(uuid)", args: (f) => ({ p_venue_id: f.venueId }) },
  {
    signature: "venue_search_events(uuid,text[],text[],text,integer,integer,integer,date,integer)",
    args: (f) => ({
      p_venue_id: f.venueId, p_words: ["couple"], p_alts: ["couple"], p_digits: null,
      p_day: null, p_month: null, p_year: null, p_today: "2027-01-01", p_limit: 10,
    }),
  },
  {
    signature: "venue_space_check(uuid,text,uuid[],date,time without time zone,time without time zone,uuid[],uuid,uuid)",
    args: (f) => ({ p_venue_id: f.venueId, p_kind: "reservation", p_room_ids: [f.roomId], p_date: "2027-07-02", p_start: "19:00", p_end: null }),
  },
  { signature: "venue_unseen_change_sections(uuid)", args: (f) => ({ p_venue_id: f.venueId }) },
];

/** These answer false or null for another venue. */
const SILENT = [
  "discard_unbooked_reservation(uuid)",
  "get_event_username(uuid)",
  "is_venue_staff_for(uuid)",
  "is_venue_writable_for(uuid)",
  "reservation_tables_first_claim(uuid)",
];

/** These take no argument, so there is no other venue to ask about. */
const ABOUT_THE_CALLER = ["my_venue_restriction()", "staff_mfa_satisfied()"];

function matches(row: Row, key: Key): boolean {
  return Object.entries(key).every(([k, v]) => row[k] === v);
}

type Eqable = { eq: (column: string, value: string) => Eqable };

/** Applies `.eq(column, value)` for every column of the key. */
function filtered<Q>(query: Q, key: Key): Q {
  let q = query as unknown as Eqable;
  for (const [k, v] of Object.entries(key)) q = q.eq(k, v);
  return q as unknown as Q;
}

async function adminRead(table: string, key: Key): Promise<Row[]> {
  const { data, error } = await filtered(admin.from(table).select("*"), key);
  if (error) throw new Error(`${table}: ${error.message}`);
  return data as Row[];
}

async function signIn(email: string): Promise<SupabaseClient> {
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return client;
}

beforeAll(async () => {
  [A, B] = await Promise.all([createVenueFixture("A"), createVenueFixture("B")]);
  staffA = await signIn(A.email);
  anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}, 60_000);

afterAll(async () => {
  await staffA?.auth.signOut();
  for (const f of [A, B]) if (f) await admin.auth.admin.deleteUser(f.userId);
  const venueIds = [A?.venueId, B?.venueId, ...strayVenueIds].filter(Boolean) as string[];
  if (venueIds.length) await admin.from("venues").delete().in("id", venueIds);
});

describe("RLS isolation (TEST-003)", () => {
  it("covers every STAFF table from rls_guard (and nothing else)", async () => {
    // The authoritative list: tables `authenticated` holds a grant on.
    const db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await db.connect();
    try {
      const { rows } = await db.query<{ table_name: string }>(`
        select table_name from information_schema.role_table_grants
          where table_schema = 'public' and grantee = 'authenticated'
        union
        select table_name from information_schema.column_privileges
          where table_schema = 'public' and grantee = 'authenticated'
        order by 1`);
      // audit_log is select-only for staff (no CRUD to isolate); its venue
      // scoping is tested in audit_log.test.ts.
      const READ_ONLY_TESTED_ELSEWHERE = new Set(["audit_log"]);
      expect(CASES.map((c) => c.table).sort()).toEqual(
        rows.map((r) => r.table_name).filter((t) => !READ_ONLY_TESTED_ELSEWHERE.has(t)).sort(),
      );
    } finally {
      await db.end();
    }
  });

  describe.each(CASES)("$table", (c) => {
    it("staff A sees its own row but none of venue B's", async () => {
      // `as "*"` keeps the typed client happy with a per-case column list.
      const { data: all, error } = await staffA.from(c.table).select((c.columns ?? "*") as "*");
      expect(error).toBeNull();
      const rows = all as Row[];
      expect(rows.some((r) => matches(r, c.key(A))), "own row visible").toBe(true);
      expect(rows.filter((r) => matches(r, c.key(B)))).toEqual([]);

      const { data: direct } = await filtered(staffA.from(c.table).select((c.columns ?? "*") as "*"), c.key(B));
      expect(direct ?? []).toEqual([]);
    });

    it("staff A cannot update venue B's row", async () => {
      const before = await adminRead(c.table, c.key(B));
      expect(before).toHaveLength(1);
      const { data } = await filtered(staffA.from(c.table).update(c.update(A)), c.key(B)).select();
      expect(data ?? []).toEqual([]);
      expect(await adminRead(c.table, c.key(B))).toEqual(before);
    });

    it("staff A cannot delete venue B's row", async () => {
      const before = await adminRead(c.table, c.key(B));
      expect(before).toHaveLength(1);
      const { data } = await filtered(staffA.from(c.table).delete(), c.key(B)).select();
      expect(data ?? []).toEqual([]);
      expect(await adminRead(c.table, c.key(B))).toEqual(before);
    });

    it("staff A cannot insert a row into venue B", async () => {
      for (const values of c.inserts(A, B)) {
        const { data, error } = await staffA.from(c.table).insert(values).select();
        if (c.table === "venues" && data) strayVenueIds.push(...(data as { id: string }[]).map((v) => v.id));
        // 42501: RLS refused it; 23514: the same-venue reference trigger
        // (migration 0045) refused it first. Either way nothing is written.
        expect(["42501", "23514"], `${c.table} insert ${JSON.stringify(values)}`).toContain(error?.code);
      }
    });

    it("anon can neither read nor write it", async () => {
      const { data: rows } = await anon.from(c.table).select("*");
      expect(rows ?? []).toEqual([]);

      for (const f of [A, B]) {
        const before = await adminRead(c.table, c.key(f));
        await filtered(anon.from(c.table).update(c.update(f)), c.key(f));
        await filtered(anon.from(c.table).delete(), c.key(f));
        expect(await adminRead(c.table, c.key(f))).toEqual(before);
      }

      for (const values of [...c.inserts(A, B), ...c.inserts(B, A)]) {
        const { data, error } = await anon.from(c.table).insert(values).select();
        if (c.table === "venues" && data) strayVenueIds.push(...(data as { id: string }[]).map((v) => v.id));
        expect(error?.code, `${c.table} anon insert`).toBe("42501");
      }
    });
  });

  describe("SECURITY DEFINER functions staff may call", () => {
    it("covers every one of them (and nothing else)", async () => {
      const db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
      await db.connect();
      try {
        const { rows } = await db.query<{ signature: string }>(`
          select p.oid::regprocedure::text as signature from pg_proc p
          where p.pronamespace = 'public'::regnamespace and p.prosecdef
            and has_function_privilege('authenticated', p.oid, 'EXECUTE')`);
        expect([...REFUSING.map((c) => c.signature), ...SILENT, ...ABOUT_THE_CALLER].sort()).toEqual(rows.map((r) => r.signature).sort());
      } finally {
        await db.end();
      }
    });

    it.each(REFUSING)("$signature answers for its own venue and refuses venue B", async ({ signature, args }) => {
      const fn = signature.slice(0, signature.indexOf("("));
      expect((await staffA.rpc(fn, args(A))).error, "own venue").toBeNull();
      const { data, error } = await staffA.rpc(fn, args(B));
      expect(error?.code, "venue B").toBe("42501");
      expect(data).toBeNull();
    });

    it("naming its own venue or event next to venue B's event, hall or table gives nothing away", async () => {
      expect((await staffA.rpc("effective_features", { p_venue_id: A.venueId, p_event_id: B.eventId })).error?.code).toBe("42501");

      for (const fn of ["event_seat_list", "event_room_tables_for_staff"]) {
        expect((await staffA.rpc(fn, { p_event_id: A.eventId, p_room_id: A.roomId })).data, fn).toHaveLength(1);
        expect((await staffA.rpc(fn, { p_event_id: A.eventId, p_room_id: B.roomId })).data, fn).toEqual([]);
      }

      // Both venues have a reservation at that hour, each on its own table.
      const spaceCheck = (roomId: string, tableId: string) =>
        staffA.rpc("venue_space_check", {
          p_venue_id: A.venueId, p_kind: "reservation", p_room_ids: [roomId], p_date: "2027-07-02", p_start: "19:00", p_end: null, p_table_ids: [tableId],
        });
      expect((await spaceCheck(A.roomId, A.roomLayoutElementId)).data).toBe("Масата 1 е зафатена во тоа време.");
      expect((await spaceCheck(B.roomId, B.roomLayoutElementId)).error?.code).toBe("42501");
      expect(await spaceCheck(A.roomId, B.roomLayoutElementId)).toMatchObject({ data: null, error: null });
    });

    it("is_venue_staff_for and is_venue_writable_for are true for its own venue only", async () => {
      for (const fn of ["is_venue_staff_for", "is_venue_writable_for"]) {
        expect((await staffA.rpc(fn, { target_venue_id: A.venueId })).data, fn).toBe(true);
        expect((await staffA.rpc(fn, { target_venue_id: B.venueId })).data, fn).toBe(false);
      }
    });

    it("get_event_username knows its own couples only", async () => {
      expect((await staffA.rpc("get_event_username", { p_event_id: A.eventId })).data).toBe(A.username);
      expect(await staffA.rpc("get_event_username", { p_event_id: B.eventId })).toMatchObject({ data: null, error: null });
    });

    it("a reservation just made can be claimed and discarded by its own venue only", async () => {
      // The fixture's reservation holds a table, which both functions leave alone.
      const justMade = async (f: VenueFixture) =>
        (await one<{ id: string }>("reservations", {
          venue_id: f.venueId, room_id: f.roomId, guest_name: `${RUN} just made`, phone: "070000001",
          date: "2027-07-03", start_time: "19:00", party_size: 2,
        })).id;
      const own = await justMade(A);
      const other = await justMade(B);
      expect((await staffA.rpc("reservation_tables_first_claim", { p_reservation_id: own })).data).toBe(true);
      expect((await staffA.rpc("reservation_tables_first_claim", { p_reservation_id: other })).data).toBe(false);

      expect((await staffA.rpc("discard_unbooked_reservation", { p_reservation_id: other })).data).toBe(false);
      expect(await adminRead("reservations", { id: other })).toHaveLength(1);
      expect((await staffA.rpc("discard_unbooked_reservation", { p_reservation_id: own })).data).toBe(true);
      expect(await adminRead("reservations", { id: own })).toEqual([]);
    });

    it("my_venue_restriction is about the caller's venue, and there is no second factor to satisfy", async () => {
      const setB = (restriction: string) => admin.from("venues").update({ restriction }).eq("id", B.venueId);
      expect((await setB("warning")).error).toBeNull();
      try {
        expect((await staffA.rpc("my_venue_restriction")).data).toBe("none");
      } finally {
        await setB("none");
      }
      expect((await staffA.rpc("staff_mfa_satisfied")).data).toBe(true);
    });
  });

  describe("staff A cannot move its own rows into venue B", () => {
    it.each([
      ["rooms", () => ({ id: A.roomId }), () => ({ venue_id: B.venueId })],
      ["menu_templates", () => ({ id: A.menuTemplateId }), () => ({ venue_id: B.venueId })],
      ["menu_items", () => ({ id: A.menuItemId }), () => ({ venue_id: B.venueId })],
      ["events", () => ({ id: A.eventId }), () => ({ venue_id: B.venueId })],
      ["table_types", () => ({ id: A.tableTypeId }), () => ({ room_id: B.roomId })],
      ["room_fixed_elements", () => ({ id: A.fixedElementId }), () => ({ room_id: B.roomId })],
      ["room_layout_elements", () => ({ id: A.roomLayoutElementId }), () => ({ room_id: B.roomId })],
      ["event_layout_elements", () => ({ id: A.eventLayoutElementId }), () => ({ event_id: B.eventId })],
      ["event_showcase_photos", () => ({ id: A.showcasePhotoId }), () => ({ event_id: B.eventId })],
      ["event_seat_assignments", () => ({ id: A.seatAssignmentId }), () => ({ event_id: B.eventId, room_id: B.roomId, layout_element_id: B.eventLayoutElementId, seat_number: 3 })],
      ["reservations", () => ({ id: A.reservationId }), () => ({ venue_id: B.venueId, room_id: B.roomId })],
    ] as [string, () => Key, () => Row][])("%s", async (table, key, patch) => {
      const before = await adminRead(table, key());
      expect(before).toHaveLength(1);
      const { error } = await filtered(staffA.from(table).update(patch()), key());
      expect(["42501", "23514"]).toContain(error?.code);
      expect(await adminRead(table, key())).toEqual(before);
    });

    // event_rooms (Plan 2, migration 0096): staff has no write policy at
    // all now (reads only — writes go through the gated /api/venue/events
    // routes via service role), so an update's RLS filter just matches zero
    // rows rather than throwing an explicit permission error — "moving it
    // into venue B" is impossible the same way any other write is.
    it("event_rooms", async () => {
      const key = { event_id: A.eventId, room_id: A.roomId };
      const before = await adminRead("event_rooms", key);
      expect(before).toHaveLength(1);
      await filtered(staffA.from("event_rooms").update({ room_id: B.room2Id }), key);
      expect(await adminRead("event_rooms", key)).toEqual(before);
    });

    // event_menu_templates (0115): same read-only treatment as event_rooms
    // from day one — writes only happen through create_event_full.
    it("event_menu_templates", async () => {
      const key = { event_id: A.eventId, menu_template_id: A.menuTemplateId };
      const before = await adminRead("event_menu_templates", key);
      expect(before).toHaveLength(1);
      await filtered(staffA.from("event_menu_templates").update({ menu_template_id: B.menuTemplateId }), key);
      expect(await adminRead("event_menu_templates", key)).toEqual(before);
    });
  });

  describe("staff A can still manage its own venue (non-vacuous)", () => {
    it("makes its own reservations; halls, table types and menus only through the manager routes (0189, 0190)", async () => {
      // 0190: no browser inserts or updates of halls, floor plans, table
      // types or menus — every change goes through a manager route.
      const { error: roomError } = await staffA.from("rooms").insert({ venue_id: A.venueId, name: `${RUN} own room` });
      expect(roomError?.code).toBe("42501");
      const { error: ttError } = await staffA.from("table_types").insert({
        room_id: A.roomId, name: "own", shape: "rectangular", seats: 6, width_cm: 80, length_cm: 200, quantity: 2,
      });
      expect(ttError?.code).toBe("42501");
      const { error: itemError } = await staffA
        .from("menu_items")
        .insert({ venue_id: A.venueId, course: "dessert", name: `${RUN} own dessert`, tiers: ["special"] });
      expect(itemError?.code).toBe("42501");
      const { error: mtiError } = await staffA
        .from("menu_template_items")
        .insert({ menu_template_id: A.menuTemplateId, menu_item_id: A.menuItemId });
      expect(mtiError?.code).toBe("42501");
      for (const [table, id, patch] of [
        ["rooms", A.roomId, { name: "x" }],
        ["table_types", A.tableTypeId, { seats: 2 }],
        ["menu_templates", A.menuTemplateId, { name: "x" }],
        ["room_layout_elements", A.roomLayoutElementId, { x_cm: 1 }],
      ] as const) {
        const { error } = await staffA.from(table).update(patch).eq("id", id);
        expect(error?.code, table).toBe("42501");
      }
      // Reading stays.
      expect((await staffA.from("rooms").select("id").eq("id", A.roomId)).data).toHaveLength(1);

      // event_rooms (Plan 2, migration 0096): no longer staff-writable at
      // all — room assignments go through the gated /api/venue/events
      // routes (service role) now, not this direct RLS-bound insert.
      const { error: erError } = await staffA.from("event_rooms").insert({ event_id: A.eventId, room_id: A.room2Id });
      expect(erError?.code).toBe("42501");

      const { data: res, error: resError } = await staffA
        .from("reservations")
        .insert({
          venue_id: A.venueId,
          room_id: A.roomId,
          guest_name: "own",
          phone: "2",
          date: "2027-08-01",
          start_time: "13:00",
          party_size: 3,
          server_name: "Келнер", // 0188: staff bookings name the staff member
        })
        .select()
        .single();
      expect(resError).toBeNull();

      // events (Plan 2, migration 0096): guest_count_estimate and the rest
      // of the "business" columns are no longer staff-writable directly —
      // only the gated /api/venue/events routes (service role) write them
      // now. The one column staff used to keep direct write access to
      // (seating_unseen_at, narrowed by column grant rather than RLS) was
      // removed with it in the Project A seating remodel (migration 0136):
      // seating changes now go through event_seating_proposals, so staff
      // has no direct column-write grant left on events at all.
      const { error: gatedColumnError } = await staffA.from("events").update({ guest_count_estimate: 120 }).eq("id", A.eventId);
      expect(gatedColumnError?.code).toBe("42501");

      const { error: noDirectWriteError } = await staffA
        .from("events")
        .update({ layout_history: {} })
        .eq("id", A.eventId);
      expect(noDirectWriteError?.code).toBe("42501");

      // venues (0107): Поставки is owner-only, so even renaming the own
      // venue goes through the owner-gated /api/venue/settings route now.
      const { error: venueError } = await staffA.from("venues").update({ name: `${RUN} Venue A renamed` }).eq("id", A.venueId);
      expect(venueError?.code).toBe("42501");

      // reservations (0178): no direct delete — hard deletes go through the
      // audited /api/venue/reservations/[id] route. Deleting the room still
      // takes its reservations with it (cascade).
      const { error: deleteResError } = await staffA.from("reservations").delete().eq("id", res!.id);
      expect(deleteResError?.code).toBe("42501");
      // reservations (0189): no direct update either — status, tables and
      // deletes all go through the audited routes.
      const { error: updateResError } = await staffA.from("reservations").update({ party_size: 5 }).eq("id", res!.id);
      expect(updateResError?.code).toBe("42501");
      // 0189: halls, floor plans, table types and menus are deleted only
      // through the manager routes (service role), which refuse a hall
      // still in use instead of cascading its bookings away.
      for (const [table, id] of [["rooms", A.roomId], ["menu_templates", A.menuTemplateId], ["table_types", A.tableTypeId], ["room_layout_elements", A.roomLayoutElementId]] as const) {
        const { error } = await staffA.from(table).delete().eq("id", id);
        expect(error?.code, table).toBe("42501");
      }
      expect(await adminRead("rooms", { id: A.roomId })).toHaveLength(1);
    });
  });
});
