// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Client } from "pg";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createEvent, updateEvent, type UpdateEventInput } from "@/lib/venue/events";
import { createReservation, setReservationStatus } from "@/lib/venue/reservations";
import { checkSpace } from "@/lib/venue/space";
import { POST as spaceCheckPost } from "@/app/api/venue/space-check/route";

// A status written straight on the row (service role) — staff change it
// only through the audited route since 0189.
async function updateReservationStatus(id: string, status: string, client: import("@supabase/supabase-js").SupabaseClient): Promise<void> {
  const { error } = await client.from("reservations").update({ status }).eq("id", id);
  if (error) throw error;
}

// Decision 3 / 0186: one space rule, enforced by the database. A full event
// takes the whole hall for its span; mini events and table reservations
// claim only their tables; cancelled/completed never block; spans run past
// midnight. Decision 2: a mini event's reservation follows its event.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const stamp = Date.now();
const EMAIL = `space-rules-${stamp}@test.local`;
const PASSWORD = "staff-password-123";
let userId: string;
let seq = 0;

// The route's staff session: a staff user of this test's venue.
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
let db: Client;
let venueId: string;
let hallA: string;
let hallB: string;
let a1: string;
let a2: string;
let a3: string;
let b1: string;

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await db.connect();
  venueId = (await admin.from("venues").insert({ name: `Space rules ${stamp}` }).select("id").single()).data!.id;
  hallA = (await admin.from("rooms").insert({ venue_id: venueId, name: "Голема сала" }).select("id").single()).data!.id;
  hallB = (await admin.from("rooms").insert({ venue_id: venueId, name: "Мала сала" }).select("id").single()).data!.id;
  const table = (room: string, at: string) => ({
    room_id: room, element_type: "table", x_cm: 0, y_cm: 0, width_cm: 150, length_cm: 150, created_at: at,
  });
  const { data: tables } = await admin
    .from("room_layout_elements")
    .insert([table(hallA, "2026-01-01T00:00:01Z"), table(hallA, "2026-01-01T00:00:02Z"), table(hallA, "2026-01-01T00:00:03Z"), table(hallB, "2026-01-01T00:00:01Z")])
    .select("id, room_id, created_at")
    .order("created_at");
  [a1, a2, a3] = tables!.filter((t) => t.room_id === hallA).map((t) => t.id);
  b1 = tables!.find((t) => t.room_id === hallB)!.id;
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId });
});

afterAll(async () => {
  await db.end();
  if (userId) await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().eq("id", venueId);
});

/** Each test its own month (2031-01, 2031-02, ...), so tests sharing the halls never meet. */
let monthSeq = 0;
function month() {
  monthSeq += 1;
  const year = 2030 + Math.ceil(monthSeq / 12);
  const m = String(((monthSeq - 1) % 12) + 1).padStart(2, "0");
  return (day: number) => `${year}-${m}-${String(day).padStart(2, "0")}`;
}

function event(o: { date: string; start?: string | null; end?: string | null; rooms?: string[]; mode?: "full" | "mini"; type?: "wedding" | "birthday" }) {
  seq += 1;
  return createEvent(
    {
      venue_id: venueId,
      couple_names: `Space ${seq}`,
      event_date: o.date,
      start_time: o.start ?? null,
      end_time: o.end ?? null,
      event_type: o.type ?? "wedding",
      room_ids: o.rooms ?? [hallA],
      menu_template_ids: [],
      contacts: { contact_email: "a@example.mk", contact_phone: "070 123 456" },
      credentials: { username: `space-${stamp}-${seq}`, password: "a-strong-password-1" },
      seating_mode: o.mode ?? "full",
    },
    admin,
  );
}

/** An event from before 0191, when the times could be left out: written straight to the tables. */
async function oldEvent(o: { date: string; start?: string | null; end?: string | null; rooms?: string[] }): Promise<string> {
  seq += 1;
  const { data, error } = await admin
    .from("events")
    .insert({
      venue_id: venueId, couple_names: `Old ${seq}`, event_date: o.date, start_time: o.start ?? null, end_time: o.end ?? null,
      event_type: "wedding", status: "confirmed", guest_count_estimate: 50,
    })
    .select("id")
    .single();
  if (error) throw error;
  const rooms = o.rooms ?? [hallA];
  if (rooms.length > 0) {
    const { error: roomsError } = await admin.from("event_rooms").insert(rooms.map((room_id) => ({ event_id: data.id, room_id })));
    if (roomsError) throw roomsError;
  }
  return data.id;
}

/** A table booking written straight to the database (no app pre-check), as a racing request would. */
async function rawBooking(o: { date: string; start: string; end?: string | null; room?: string; tables?: string[]; status?: string }) {
  const { data, error } = await admin
    .from("reservations")
    .insert({
      venue_id: venueId, room_id: o.room ?? hallA, guest_name: "Гостин", phone: "070", date: o.date,
      start_time: o.start, end_time: o.end ?? null, party_size: 2, status: o.status ?? "reserved",
    })
    .select("id")
    .single();
  if (error) return { id: null, error };
  if (o.tables?.length) {
    const { error: tablesError } = await admin.from("reservation_tables").insert(o.tables.map((t) => ({ reservation_id: data.id, layout_element_id: t })));
    return { id: data.id as string, error: tablesError };
  }
  return { id: data.id as string, error: null };
}

async function eventRow(id: string) {
  return (await admin.from("events").select("event_date, start_time, end_time, status").eq("id", id).single()).data!;
}
async function miniReservation(eventId: string) {
  return (await admin.from("reservations").select("id, room_id, date, start_time, end_time, status, reservation_tables(layout_element_id)").eq("event_id", eventId).single()).data!;
}

function edit(id: string, o: Partial<UpdateEventInput> & { event_date: string; start_time: string | null; end_time: string | null }) {
  return updateEvent(
    id,
    venueId,
    {
      couple_names: "Edited",
      status: "confirmed",
      event_type: "wedding",
      guest_count_estimate: 50,
      room_ids: [hallA],
      added_menu_ids: [],
      removed_menu_ids: [],
      seating_self_edit_enabled: null,
      ...o,
    },
    admin,
  );
}

describe("full events take the whole hall", () => {
  it("a second full event overlapping in the same hall is refused, with what holds it; another hall or a later time is fine", async () => {
    const d = month();
    await event({ date: d(10), start: "18:00", end: "02:00" });
    await expect(event({ date: d(10), start: "12:00", end: "19:00" })).rejects.toThrow("Салата „Голема сала“ е зафатена од 18:00 до 02:00 (свадба).");
    await expect(event({ date: d(10), start: "12:00", end: "19:00", rooms: [hallB] })).resolves.toBeTruthy();
    // Ends exactly when the other one starts: no overlap.
    await expect(event({ date: d(10), start: "14:00", end: "18:00" })).resolves.toBeTruthy();
    // Nothing of the refused one is left (event, halls, couple login).
    const { count } = await admin.from("events").select("id", { count: "exact", head: true }).eq("venue_id", venueId).eq("event_date", d(10));
    expect(count).toBe(3);
  });

  it("past midnight: an event 20:00–02:00 holds the hall into the next morning, and the message gives its date", async () => {
    const d = month();
    await event({ date: d(10), start: "20:00", end: "02:00" });
    const early = await rawBooking({ date: d(11), start: "01:00", end: "03:00" });
    expect(early.error).toMatchObject({ code: "23P01", hint: "space_conflict" });
    expect(early.error!.message).toBe(`Салата „Голема сала“ е зафатена на ${d(10).split("-").reverse().join(".")} од 20:00 до 02:00 (свадба).`);
    expect((await rawBooking({ date: d(11), start: "02:00", end: "04:00" })).error).toBeNull();
    // And from the other side: a full event the next day starting at 01:00.
    await expect(event({ date: d(11), start: "01:30", end: "05:00", type: "birthday" })).rejects.toThrow(/зафатена/);
  });

  it("an older event with no end time: until the end of that day; with no times at all: the whole day", async () => {
    const d = month();
    await oldEvent({ date: d(10), start: "18:00" });
    expect((await rawBooking({ date: d(10), start: "23:00" })).error?.message).toBe("Салата „Голема сала“ е зафатена од 18:00 до 00:00 (свадба).");
    expect((await rawBooking({ date: d(11), start: "00:30" })).error).toBeNull();
    await oldEvent({ date: d(15), rooms: [hallB] });
    expect((await rawBooking({ date: d(15), start: "08:00", room: hallB })).error?.message).toBe("Салата „Мала сала“ е зафатена цел ден (свадба).");
  });

  it("a table reservation in the hall blocks a full event; a full event blocks a reservation (with or without tables)", async () => {
    const d = month();
    expect((await rawBooking({ date: d(10), start: "12:00", end: "14:00", tables: [a1] })).error).toBeNull();
    await expect(event({ date: d(10), start: "13:00", end: "17:00" })).rejects.toThrow("Салата „Голема сала“ е зафатена од 12:00 до 14:00 (резервација на маси).");
    await event({ date: d(10), start: "18:00", end: "23:00" });
    await expect(
      createReservation(
        { venue_id: venueId, room_id: hallA, guest_name: "Г", phone: "070", date: d(10), start_time: "20:00", party_size: 2, table_ids: [a2] },
        admin,
      ),
    ).rejects.toThrow("Салата „Голема сала“ е зафатена од 18:00 до 23:00 (свадба).");
  });

  it("a mini event blocks a full event in its hall, and a full event blocks a new mini event", async () => {
    const d = month();
    await event({ date: d(10), start: "12:00", end: "15:00", mode: "mini", type: "birthday" });
    await expect(event({ date: d(10), start: "14:00", end: "20:00" })).rejects.toThrow("Салата „Голема сала“ е зафатена од 12:00 до 15:00 (роденден, мини настан).");
    await event({ date: d(12), start: "18:00", end: "23:00" });
    await expect(event({ date: d(12), start: "19:00", end: "21:00", mode: "mini" })).rejects.toThrow("Салата „Голема сала“ е зафатена од 18:00 до 23:00 (свадба).");
  });
});

describe("mini events and table reservations claim only their tables", () => {
  it("share a hall when the tables are free; the same table at an overlapping time is refused with its number", async () => {
    const d = month();
    const mini = await event({ date: d(10), start: "19:00", end: "23:00", mode: "mini" });
    const res = await miniReservation(mini.id);
    await admin.from("reservation_tables").insert({ reservation_id: res.id, layout_element_id: a1 });
    expect((await rawBooking({ date: d(10), start: "20:00", end: "22:00", tables: [a2] })).error).toBeNull();
    const clash = await rawBooking({ date: d(10), start: "21:00", end: "22:00", tables: [a1] });
    expect(clash.error).toMatchObject({ code: "23P01", message: "Масата 1 е зафатена во тоа време." });
    // A second mini event in the same hall is fine too (no tables yet).
    await expect(event({ date: d(10), start: "20:00", end: "22:00", mode: "mini" })).resolves.toBeTruthy();
    // The pre-check names every taken table.
    expect(
      await checkSpace(venueId, { kind: "reservation", room_ids: [hallA], date: d(10), start_time: "21:00", end_time: "22:00", table_ids: [a1, a2, a3] }, admin),
    ).toBe("Масите 1, 2 се зафатени во тоа време.");
  });
});

describe("cancelled and completed never block", () => {
  it("a cancelled full event leaves the hall free; a completed reservation doesn't block an event", async () => {
    const d = month();
    const full = await event({ date: d(10), start: "18:00", end: "23:00" });
    await admin.from("events").update({ status: "cancelled" }).eq("id", full.id);
    expect((await rawBooking({ date: d(10), start: "19:00" })).error).toBeNull();

    const done = await rawBooking({ date: d(12), start: "12:00", end: "14:00", tables: [a1] });
    await updateReservationStatus(done.id!, "completed", admin);
    await expect(event({ date: d(12), start: "12:00", end: "16:00" })).resolves.toBeTruthy();
  });

  it("reopening a cancelled event or restoring a cancelled reservation is checked again", async () => {
    const d = month();
    const full = await event({ date: d(10), start: "18:00", end: "23:00" });
    await admin.from("events").update({ status: "cancelled" }).eq("id", full.id);
    expect((await rawBooking({ date: d(10), start: "19:00" })).error).toBeNull();
    const reopen = await admin.from("events").update({ status: "confirmed" }).eq("id", full.id);
    expect(reopen.error?.message).toBe("Салата „Голема сала“ е зафатена од 19:00 до 22:00 (резервација на маси).");
    expect((await eventRow(full.id)).status).toBe("cancelled");

    const booking = await rawBooking({ date: d(14), start: "12:00", end: "14:00", room: hallB, tables: [b1] });
    await setReservationStatus(booking.id!, venueId, "cancelled", { actorId: null, managerName: null }, admin);
    await event({ date: d(14), start: "10:00", end: "16:00", rooms: [hallB] });
    await expect(setReservationStatus(booking.id!, venueId, "reserved", { actorId: null, managerName: null }, admin)).rejects.toThrow(
      "Салата „Мала сала“ е зафатена од 10:00 до 16:00 (свадба).",
    );
  });
});

describe("edit: the same rule, only when date/time/hall/status change", () => {
  it("moving a full event onto a taken slot is refused and nothing changes; moving it to a free one works", async () => {
    const d = month();
    await event({ date: d(10), start: "18:00", end: "23:00" });
    const other = await event({ date: d(11), start: "18:00", end: "23:00" });
    await expect(edit(other.id, { event_date: d(10), start_time: "20:00", end_time: "01:00" })).rejects.toThrow(
      "Салата „Голема сала“ е зафатена од 18:00 до 23:00 (свадба).",
    );
    expect(await eventRow(other.id)).toMatchObject({ event_date: d(11), start_time: "18:00:00" });
    // Into another hall at that time: free.
    await edit(other.id, { event_date: d(10), start_time: "20:00", end_time: "01:00", room_ids: [hallB] });
    expect((await eventRow(other.id)).event_date).toBe(d(10));
    // A reservation moved onto the full event is refused as well.
    const booking = await rawBooking({ date: d(12), start: "12:00", end: "14:00" });
    const moved = await admin.from("reservations").update({ date: d(10), start_time: "19:00" }).eq("id", booking.id!);
    expect(moved.error?.message).toBe("Салата „Голема сала“ е зафатена од 18:00 до 23:00 (свадба).");
  });

  it("rows that already overlapped (before 0186) stay editable for anything but date/time/hall", async () => {
    const d = month();
    const first = await event({ date: d(10), start: "18:00", end: "23:00" });
    const second = await event({ date: d(20), start: "18:00", end: "23:00" });
    // Old data: the second event on the same evening, written past the rule.
    await db.query("begin");
    await db.query("set local session_replication_role = replica");
    await db.query("update events set event_date = $1 where id = $2", [d(10), second.id]);
    await db.query("commit");

    await expect(edit(second.id, { event_date: d(10), start_time: "18:00", end_time: "23:00", guest_count_estimate: 99 })).resolves.toBeTruthy();
    await expect(edit(first.id, { event_date: d(10), start_time: "18:00", end_time: "23:00", couple_names: "Renamed" })).resolves.toBeTruthy();
    await expect(edit(second.id, { event_date: d(10), start_time: "19:00", end_time: "23:00" })).rejects.toThrow(/зафатена/);
  });
});

describe("a mini event's reservation follows its event (decision 2)", () => {
  it("date and hours move its reservation and tables; taken tables at the new slot refuse the whole save", async () => {
    const d = month();
    const mini = await event({ date: d(10), start: "19:00", end: "23:00", mode: "mini" });
    const res = await miniReservation(mini.id);
    await admin.from("reservation_tables").insert([{ reservation_id: res.id, layout_element_id: a1 }, { reservation_id: res.id, layout_element_id: a2 }]);
    // Tables 1 and 2 are booked the next evening.
    expect((await rawBooking({ date: d(11), start: "20:00", end: "22:00", tables: [a1, a2] })).error).toBeNull();

    await expect(edit(mini.id, { event_date: d(11), start_time: "19:00", end_time: "23:00" })).rejects.toThrow("Масите 1, 2 се зафатени во тоа време.");
    expect((await eventRow(mini.id)).event_date).toBe(d(10));
    expect((await miniReservation(mini.id)).date).toBe(d(10));

    await edit(mini.id, { event_date: d(12), start_time: "20:00", end_time: "01:00" });
    const moved = await miniReservation(mini.id);
    expect(moved).toMatchObject({ date: d(12), start_time: "20:00:00", end_time: "01:00:00", room_id: hallA });
    expect(moved.reservation_tables.map((t: { layout_element_id: string }) => t.layout_element_id).sort()).toEqual([a1, a2].sort());
    // Its tables really hold the new slot (past midnight).
    expect((await rawBooking({ date: d(13), start: "00:30", end: "02:00", tables: [a1] })).error?.message).toBe("Масата 1 е зафатена во тоа време.");
  });

  it("a new hall: refused without tables there, moves with them", async () => {
    const d = month();
    const mini = await event({ date: d(10), start: "19:00", end: "23:00", mode: "mini" });
    const res = await miniReservation(mini.id);
    await admin.from("reservation_tables").insert({ reservation_id: res.id, layout_element_id: a3 });

    await expect(edit(mini.id, { event_date: d(10), start_time: "19:00", end_time: "23:00", room_ids: [hallB] })).rejects.toThrow("Изберете маси во новата сала.");
    // A table of the old hall is no table of the new one.
    await expect(edit(mini.id, { event_date: d(10), start_time: "19:00", end_time: "23:00", room_ids: [hallB], table_ids: [a1] })).rejects.toBeTruthy();

    await edit(mini.id, { event_date: d(10), start_time: "19:00", end_time: "23:00", room_ids: [hallB], table_ids: [b1] });
    const moved = await miniReservation(mini.id);
    expect(moved.room_id).toBe(hallB);
    expect(moved.reservation_tables.map((t: { layout_element_id: string }) => t.layout_element_id)).toEqual([b1]);
    const { data: rooms } = await admin.from("event_rooms").select("room_id").eq("event_id", mini.id);
    expect(rooms!.map((r) => r.room_id)).toEqual([hallB]);
  });

  it("a mini event moved onto a full event's hours is refused", async () => {
    const d = month();
    await event({ date: d(11), start: "18:00", end: "23:00" });
    const mini = await event({ date: d(10), start: "19:00", end: "22:00", mode: "mini" });
    await expect(edit(mini.id, { event_date: d(11), start_time: "19:00", end_time: "22:00" })).rejects.toThrow(
      "Салата „Голема сала“ е зафатена од 18:00 до 23:00 (свадба).",
    );
    expect((await miniReservation(mini.id)).date).toBe(d(10));
  });
});

describe("races: the database refuses the second booking", () => {
  it("two full events for the same evening at the same moment: exactly one is created", async () => {
    const d = month();
    const results = await Promise.allSettled([
      event({ date: d(10), start: "18:00", end: "23:00" }),
      event({ date: d(10), start: "19:00", end: "01:00" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/^Салата „Голема сала“ е зафатена/);
  });

  it("a reservation committed while a full event's check holds the hall waits, then is refused", async () => {
    const d = month();
    const other = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await other.connect();
    try {
      await db.query("begin");
      const { rows } = await db.query(
        "insert into events (venue_id, couple_names, event_date, start_time, end_time, event_type) values ($1, 'Race', $2, '18:00', '23:00', 'wedding') returning id",
        [venueId, d(10)],
      );
      await db.query("insert into event_rooms (event_id, room_id) values ($1, $2)", [rows[0].id, hallA]);
      // The event's check runs now and holds the hall's lock until commit.
      await db.query("set constraints all immediate");

      const racing = other.query(
        "insert into reservations (venue_id, room_id, guest_name, phone, date, start_time, end_time, party_size) values ($1, $2, 'Race', '070', $3, '20:00', '21:00', 2)",
        [venueId, hallA, d(10)],
      );
      const settled = racing.then(() => "inserted", (err: { message: string }) => err.message);
      await new Promise((r) => setTimeout(r, 300));
      await db.query("commit");
      expect(await settled).toBe("Салата „Голема сала“ е зафатена од 18:00 до 23:00 (свадба).");
    } finally {
      await other.end();
    }
  });
});

describe("POST /api/venue/space-check (the forms' pre-check)", () => {
  const post = (body: unknown) =>
    spaceCheckPost(new NextRequest("http://localhost/api/venue/space-check", { method: "POST", body: JSON.stringify(body) }), undefined as never);

  it("answers staff with what is in the way, or null", async () => {
    const d = month();
    await event({ date: d(10), start: "18:00", end: "02:00" });
    const taken = await post({ kind: "reservation", room_ids: [hallA], date: d(10), start_time: "21:00", end_time: null });
    expect(taken.status).toBe(200);
    expect(await taken.json()).toEqual({ conflict: "Салата „Голема сала“ е зафатена од 18:00 до 02:00 (свадба)." });
    const free = await post({ kind: "full", room_ids: [hallB], date: d(10), start_time: "18:00", end_time: null });
    expect(await free.json()).toEqual({ conflict: null });
  });

  it("refuses a body that isn't one", async () => {
    expect((await post({ kind: "party", room_ids: [hallA], date: "2031-01-10" })).status).toBe(400);
  });

  it("venue_space_check refuses callers who aren't the venue's staff, and other venues' halls", async () => {
    const anonClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const { error } = await anonClient.rpc("venue_space_check", {
      p_venue_id: venueId, p_kind: "full", p_room_ids: [hallA], p_date: "2031-01-10", p_start: "18:00", p_end: null,
    });
    expect(error).toBeTruthy();
    const { data: otherVenue } = await admin.from("venues").insert({ name: `Space other ${stamp}` }).select("id").single();
    try {
      await expect(checkSpace(otherVenue!.id, { kind: "full", room_ids: [hallA], date: "2031-01-10", start_time: null, end_time: null }, admin)).rejects.toMatchObject({ code: "42501" });
    } finally {
      await admin.from("venues").delete().eq("id", otherVenue!.id);
    }
  });
});

describe("an event has a start and an end time (0191)", () => {
  const START = "Внесете почеток на настанот.";
  const END = "Внесете крај на настанот.";

  it("a new event without an end (or a start) time is refused, full or mini, and nothing is created", async () => {
    const d = month();
    const before = (await admin.from("events").select("id", { count: "exact", head: true }).eq("venue_id", venueId)).count;
    await expect(event({ date: d(10), start: "18:00" })).rejects.toThrow(END);
    await expect(event({ date: d(10), end: "23:00" })).rejects.toThrow(START);
    await expect(event({ date: d(10) })).rejects.toThrow(START);
    await expect(event({ date: d(10), start: "18:00", mode: "mini" })).rejects.toThrow(END);
    expect((await admin.from("events").select("id", { count: "exact", head: true }).eq("venue_id", venueId)).count).toBe(before);
    // An end at or before the start is the next day's, not a missing end.
    await event({ date: d(10), start: "18:00", end: "02:00" });
    expect((await rawBooking({ date: d(11), start: "01:00" })).error?.message).toMatch(/зафатена/);
    expect((await rawBooking({ date: d(11), start: "02:00" })).error).toBeNull();
  });

  it("an older event without an end time stays editable for everything else", async () => {
    const d = month();
    const id = await oldEvent({ date: d(10), start: "18:00" });
    await edit(id, { event_date: d(10), start_time: "18:00", end_time: null, couple_names: "Ново име", status: "preparation", guest_count_estimate: 80 });
    const row = (await admin.from("events").select("couple_names, status, guest_count_estimate, end_time").eq("id", id).single()).data!;
    expect(row).toEqual({ couple_names: "Ново име", status: "preparation", guest_count_estimate: 80, end_time: null });
    // No times at all, same story.
    const bare = await oldEvent({ date: d(20), rooms: [hallB] });
    await edit(bare, { event_date: d(20), start_time: null, end_time: null, room_ids: [hallB], couple_names: "Без време" });
    expect((await admin.from("events").select("couple_names").eq("id", bare).single()).data!.couple_names).toBe("Без време");
  });

  it("a new date, new hours or other halls need the end time; adding it saves", async () => {
    const d = month();
    const id = await oldEvent({ date: d(10), start: "18:00" });
    await expect(edit(id, { event_date: d(11), start_time: "18:00", end_time: null })).rejects.toThrow(END);
    await expect(edit(id, { event_date: d(10), start_time: "19:00", end_time: null })).rejects.toThrow(END);
    await expect(edit(id, { event_date: d(10), start_time: "18:00", end_time: null, room_ids: [hallB] })).rejects.toThrow(END);
    await expect(edit(id, { event_date: d(10), start_time: "18:00", end_time: null, room_ids: [hallA, hallB] })).rejects.toThrow(END);
    await expect(edit(id, { event_date: d(10), start_time: null, end_time: "23:00" })).rejects.toThrow(START);
    // Nothing of the refused saves stuck.
    expect(await eventRow(id)).toEqual({ event_date: d(10), start_time: "18:00:00", end_time: null, status: "confirmed" });
    expect((await admin.from("event_rooms").select("room_id").eq("event_id", id)).data).toEqual([{ room_id: hallA }]);

    await edit(id, { event_date: d(11), start_time: "18:00", end_time: "23:00" });
    expect(await eventRow(id)).toMatchObject({ event_date: d(11), start_time: "18:00:00", end_time: "23:00:00" });
    // From now on the hall is held for those hours only.
    expect((await rawBooking({ date: d(11), start: "23:30" })).error).toBeNull();
  });

  it("an event's end (or start) time cannot be taken away again", async () => {
    const d = month();
    const full = await event({ date: d(10), start: "18:00", end: "23:00" });
    await expect(edit(full.id, { event_date: d(10), start_time: "18:00", end_time: null })).rejects.toThrow(END);
    await expect(edit(full.id, { event_date: d(10), start_time: null, end_time: "23:00" })).rejects.toThrow(START);
    expect(await eventRow(full.id)).toMatchObject({ start_time: "18:00:00", end_time: "23:00:00" });
  });
});
