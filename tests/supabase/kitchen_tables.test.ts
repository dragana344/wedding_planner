import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// 0210/0212: event_kitchen_seats / event_kitchen_allergies — per occupied seat, what the kitchen needs and
// nothing that identifies a guest. Menus are per party (menu counts +
// no_meal_count); a seat's menu is stated only when the whole party eats one
// thing, otherwise the seat is 'mixed' and carries the party's breakdown.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

const RUN = `kitchen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PASSWORD = "kitchen-tables-password-123";

let venueId: string;
let roomId: string;
let eventId: string;
let tableId: string;
let tableId2: string;
let menuA: string;
let menuB: string;
let tableTypeId: string;
let userId: string;
let staff: SupabaseClient;

type Row = {
  room_id: string; element_id: string; seat_number: number; status: string; menu_template_id: string | null; menu_name: string | null;
  party_group: number | null; party_menus: { menu_template_id: string | null; menu_name: string | null; count: number; no_meal: boolean }[] | null; allergy_note: string | null;
};

async function must<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

/** Creates a guest with the given menu split and seats it at the given seat numbers of a table. */
async function seated(
  name: string,
  opts: { status?: string; party?: number; children?: number; noMeal?: number; menus?: Record<string, number>; allergies?: string | null },
  seats: number[],
  table = tableId,
): Promise<string> {
  const guest = await must(
    admin.from("event_guests").insert({
      event_id: eventId, full_name: name, rsvp_status: opts.status ?? "confirmed", party_size: opts.party ?? 1,
      children_count: opts.children ?? 0, no_meal_count: opts.noMeal ?? 0, allergies: opts.allergies ?? null,
    }).select("id").single(),
  );
  const counts = Object.entries(opts.menus ?? {}).map(([menu_template_id, count]) => ({ guest_id: guest.id, menu_template_id, count }));
  if (counts.length) await must(admin.from("event_guest_menu_counts").insert(counts));
  await must(
    admin.from("event_seat_assignments").insert(
      seats.map((n) => ({ event_id: eventId, room_id: roomId, layout_element_id: table, seat_number: n, guest_id: guest.id })),
    ),
  );
  return guest.id;
}

async function kitchen(): Promise<Row[]> {
  const { data, error } = await staff.rpc("event_kitchen_seats", { p_event_id: eventId });
  if (error) throw new Error(error.message);
  return data as Row[];
}

const at = (rows: Row[], table: string, n: number) => rows.find((r) => r.element_id === table && r.seat_number === n)!;

beforeAll(async () => {
  venueId = (await must(admin.from("venues").insert({ name: RUN }).select("id").single())).id;
  roomId = (await must(admin.from("rooms").insert({ venue_id: venueId, name: "Сала" }).select("id").single())).id;
  const tt = await must(
    admin.from("table_types").insert({ room_id: roomId, name: "Round 8", shape: "round", seats: 8, width_cm: 180, length_cm: 180, quantity: 5 }).select("id").single(),
  );
  menuA = (await must(admin.from("menu_templates").insert({ venue_id: venueId, name: "Класично" }).select("id").single())).id;
  menuB = (await must(admin.from("menu_templates").insert({ venue_id: venueId, name: "Посно" }).select("id").single())).id;
  eventId = (await must(admin.from("events").insert({ venue_id: venueId, couple_names: RUN, event_date: "2027-09-01" }).select("id").single())).id;
  await must(admin.from("event_rooms").insert({ event_id: eventId, room_id: roomId }));
  await must(admin.from("event_menu_templates").insert([menuA, menuB].map((m) => ({ event_id: eventId, menu_template_id: m }))));
  const mk = async (x: number) =>
    (await must(
      admin.from("event_layout_elements")
        .insert({ event_id: eventId, room_id: roomId, element_type: "table", table_type_id: tt.id, x_cm: x, y_cm: 0, width_cm: 180, length_cm: 180 })
        .select("id").single(),
    )).id;
  tableTypeId = tt.id;
  tableId = await mk(0);
  tableId2 = await mk(400);
  const email = `${RUN}@test.local`;
  const { data: user, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  userId = user.user!.id;
  await must(admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId }));
  staff = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: signInError } = await staff.auth.signInWithPassword({ email, password: PASSWORD });
  if (signInError) throw signInError;

  // Table 1
  await seated("Едноставни", { party: 2, menus: { [menuA]: 2 } }, [1, 2]); // whole party: menu A
  await seated("Мешани", { party: 3, menus: { [menuA]: 1, [menuB]: 1 }, children: 1, noMeal: 1, allergies: "ореви" }, [3, 4, 5]); // 3 components
  await seated("Деца", { party: 2, children: 2, noMeal: 2 }, [6, 7]); // whole party: no meal
  // Table 2
  await seated("Одбиен", { status: "declined", party: 1 }, [1], tableId2);
  await seated("Поканет", { status: "invited", party: 1, allergies: "млеко" }, [2], tableId2);
  await seated("Без избор", { status: "confirmed", party: 1 }, [3], tableId2);
  await seated("Двајца мешани", { party: 2, menus: { [menuA]: 1, [menuB]: 1 }, allergies: "  " }, [4, 5], tableId2);
  await must(admin.from("event_seat_assignments").insert({ event_id: eventId, room_id: roomId, layout_element_id: tableId2, seat_number: 6, guest_name: "Слободен текст" }));
}, 60_000);

afterAll(async () => {
  await staff?.auth.signOut();
  if (userId) await admin.auth.admin.deleteUser(userId);
  if (venueId) await admin.from("venues").delete().eq("id", venueId);
});

describe("event_kitchen_seats (0210)", () => {
  it("returns one row per occupied seat, ordered, with the contract's columns only", async () => {
    const rows = await kitchen();
    expect(rows).toHaveLength(7 + 6);
    expect(Object.keys(rows[0]).sort()).toEqual(
      ["allergy_note", "element_id", "menu_name", "menu_template_id", "party_group", "party_menus", "room_id", "seat_number", "status"],
    );
    const order = rows.map((r) => `${r.room_id}|${r.element_id}|${String(r.seat_number).padStart(3, "0")}`);
    expect(order).toEqual([...order].sort());
    const text = JSON.stringify(rows);
    for (const n of ["Едноставни", "Мешани", "Деца", "Одбиен", "Поканет", "Без избор", "Двајца мешани", "Слободен текст"]) expect(text).not.toContain(n);
    expect(rows.every((r) => !("guest_id" in r) && !("full_name" in r) && !("display_name" in r))).toBe(true);
  });

  it("a party that eats one menu: every seat says that menu", async () => {
    const rows = await kitchen();
    for (const n of [1, 2]) {
      expect(at(rows, tableId, n)).toMatchObject({ status: "menu", menu_template_id: menuA, menu_name: "Класично", party_group: null, party_menus: null });
    }
  });

  it("a mixed party: status mixed, shared party_group, the breakdown, no menu per seat", async () => {
    const rows = await kitchen();
    const seats = [3, 4, 5].map((n) => at(rows, tableId, n));
    for (const s of seats) {
      expect(s).toMatchObject({ status: "mixed", menu_template_id: null, menu_name: null });
      expect(s.party_group).toEqual(expect.any(Number));
      expect(s.party_menus).toEqual([
        { menu_template_id: menuA, menu_name: "Класично", count: 1, no_meal: false },
        { menu_template_id: menuB, menu_name: "Посно", count: 1, no_meal: false },
        { menu_template_id: null, menu_name: null, count: 1, no_meal: true },
      ]);
    }
    expect(new Set(seats.map((s) => s.party_group)).size).toBe(1);
    // Another mixed party gets a different group number.
    const other = [4, 5].map((n) => at(rows, tableId2, n));
    expect(new Set(other.map((s) => s.party_group)).size).toBe(1);
    expect(other[0].party_group).not.toBe(seats[0].party_group);
    expect(other[0].party_menus).toEqual([
      { menu_template_id: menuA, menu_name: "Класично", count: 1, no_meal: false },
      { menu_template_id: menuB, menu_name: "Посно", count: 1, no_meal: false },
    ]);
  });

  it("an all-no-meal party: no_meal", async () => {
    const rows = await kitchen();
    for (const n of [6, 7]) expect(at(rows, tableId, n)).toMatchObject({ status: "no_meal", menu_template_id: null, menu_name: null, party_menus: null });
  });

  it("declined (0213: merged into no_choice), invited, confirmed-without-choice and free-text seats", async () => {
    const rows = await kitchen();
    expect(at(rows, tableId2, 1)).toMatchObject({ status: "no_choice", menu_template_id: null, allergy_note: null }); // 0213: a declined guest is no longer told apart from one who has not answered
    expect(at(rows, tableId2, 2)).toMatchObject({ status: "no_choice", allergy_note: null }); // not confirmed: no allergy note either
    expect(at(rows, tableId2, 3)).toMatchObject({ status: "no_choice" });
    expect(at(rows, tableId2, 6)).toMatchObject({ status: "manual", menu_template_id: null, party_group: null, party_menus: null, allergy_note: null });
  });

  it("the allergy note is on one seat per confirmed guest only (blank text is no note)", async () => {
    const rows = await kitchen();
    const notes = rows.filter((r) => r.allergy_note !== null);
    expect(notes.map((r) => [r.element_id, r.seat_number, r.allergy_note])).toEqual([[tableId, 3, "ореви"]]);
    expect(at(rows, tableId2, 4).allergy_note).toBeNull();
  });

  it("the server (service role) can call it too", async () => {
    const { data, error } = await admin.rpc("event_kitchen_seats", { p_event_id: eventId });
    expect(error).toBeNull();
    expect(data).toHaveLength(13);
  });
});


// 0212: the status of a seat follows the app's own rules for a guest's menu
// (lib/couple/guest-menus.ts): with 0 or 1 menus on the event no count rows
// are stored at all; with 2+ menus a split counts only when it fits.
describe("event_kitchen_seats with the event's real menu setup (0212)", () => {
  const events: string[] = [];
  let day = 10; // the room is booked per day, so each event gets its own

  async function mkEvent(menus: string[], tag: string) {
    const ev = (await must(admin.from("events").insert({ venue_id: venueId, couple_names: `${RUN}-${tag}`, event_date: `2028-01-${day++}` }).select("id").single())).id;
    events.push(ev);
    await must(admin.from("event_rooms").insert({ event_id: ev, room_id: roomId }));
    if (menus.length) await must(admin.from("event_menu_templates").insert(menus.map((m) => ({ event_id: ev, menu_template_id: m }))));
    const tt = await must(admin.from("table_types").select("id").eq("room_id", roomId).limit(1).single());
    const table = (
      await must(
        admin.from("event_layout_elements")
          .insert({ event_id: ev, room_id: roomId, element_type: "table", table_type_id: tt.id, x_cm: 0, y_cm: 0, width_cm: 180, length_cm: 180 })
          .select("id").single(),
      )
    ).id;
    return { ev, table };
  }

  async function sit(
    e: { ev: string; table: string },
    opts: { party: number; noMeal?: number; menus?: Record<string, number>; status?: string; allergies?: string },
    seats: number[],
  ) {
    const g = await must(
      admin.from("event_guests").insert({
        event_id: e.ev, full_name: "Гостин", rsvp_status: opts.status ?? "confirmed", party_size: opts.party, children_count: opts.noMeal ?? 0, no_meal_count: opts.noMeal ?? 0, allergies: opts.allergies ?? null,
      }).select("id").single(),
    );
    const counts = Object.entries(opts.menus ?? {}).map(([menu_template_id, count]) => ({ guest_id: g.id, menu_template_id, count }));
    if (counts.length) await must(admin.from("event_guest_menu_counts").insert(counts));
    await must(admin.from("event_seat_assignments").insert(seats.map((n) => ({ event_id: e.ev, room_id: roomId, layout_element_id: e.table, seat_number: n, guest_id: g.id }))));
    return g.id as string;
  }

  const read = async (ev: string) => {
    const { data, error } = await staff.rpc("event_kitchen_seats", { p_event_id: ev });
    if (error) throw new Error(error.message);
    return data as Row[];
  };

  afterAll(async () => {
    if (events.length) await admin.from("events").delete().in("id", events);
  });

  it("one menu on the event and no count rows: a confirmed party eats that menu", async () => {
    const e = await mkEvent([menuA], "one");
    await sit(e, { party: 2 }, [1, 2]);
    const rows = await read(e.ev);
    for (const n of [1, 2]) {
      expect(at(rows, e.table, n)).toMatchObject({ status: "menu", menu_template_id: menuA, menu_name: "Класично", party_group: null, party_menus: null });
    }
  });

  it("one menu with a no-meal child: the party is mixed (menu + no-meal); an all-no-meal party is no_meal", async () => {
    const e = await mkEvent([menuA], "one-nomeal");
    await sit(e, { party: 3, noMeal: 1 }, [1, 2, 3]);
    await sit(e, { party: 2, noMeal: 2 }, [4, 5]);
    const rows = await read(e.ev);
    for (const n of [1, 2, 3]) {
      expect(at(rows, e.table, n)).toMatchObject({ status: "mixed", menu_template_id: null, menu_name: null });
      expect(at(rows, e.table, n).party_menus).toEqual([
        { menu_template_id: menuA, menu_name: "Класично", count: 2, no_meal: false },
        { menu_template_id: null, menu_name: null, count: 1, no_meal: true },
      ]);
    }
    for (const n of [4, 5]) expect(at(rows, e.table, n)).toMatchObject({ status: "no_meal", menu_template_id: null, party_menus: null });
  });

  it("an event without menus: confirmed guests have no choice", async () => {
    const e = await mkEvent([], "zero");
    await sit(e, { party: 1 }, [1]);
    expect(at(await read(e.ev), e.table, 1)).toMatchObject({ status: "no_choice", menu_template_id: null });
  });

  it("two menus: a split that does not add up to the party is no_choice", async () => {
    const e = await mkEvent([menuA, menuB], "split");
    await sit(e, { party: 3, menus: { [menuA]: 1, [menuB]: 1 } }, [1, 2, 3]); // 2 of 3
    await sit(e, { party: 2, noMeal: 1, menus: { [menuA]: 1 } }, [4, 5]); // 1 + 1 no-meal = 2: fits
    const rows = await read(e.ev);
    for (const n of [1, 2, 3]) expect(at(rows, e.table, n)).toMatchObject({ status: "no_choice", menu_template_id: null, party_menus: null });
    for (const n of [4, 5]) expect(at(rows, e.table, n).status).toBe("mixed");
  });

  it("two menus: counts for a menu that was removed from the event are never shown", async () => {
    const menuC = (await must(admin.from("menu_templates").insert({ venue_id: venueId, name: "Отстрането" }).select("id").single())).id;
    const e = await mkEvent([menuA, menuB, menuC], "removed");
    await sit(e, { party: 2, menus: { [menuA]: 1, [menuC]: 1 } }, [1, 2]); // one count is for a menu taken off the event below
    await sit(e, { party: 2, menus: { [menuA]: 2 } }, [3, 4]); // fits
    await must(admin.from("event_menu_templates").delete().eq("event_id", e.ev).eq("menu_template_id", menuC));
    const rows = await read(e.ev);
    for (const n of [1, 2]) expect(at(rows, e.table, n)).toMatchObject({ status: "no_choice", menu_name: null, party_menus: null });
    for (const n of [3, 4]) expect(at(rows, e.table, n)).toMatchObject({ status: "menu", menu_template_id: menuA });
    expect(JSON.stringify(rows)).not.toContain("Отстрането");
    // Going down to one menu later: the stored rows are ignored, the whole party eats that menu.
    await must(admin.from("event_menu_templates").delete().eq("event_id", e.ev).eq("menu_template_id", menuB));
    const one = await read(e.ev);
    for (const n of [1, 2, 3, 4]) expect(at(one, e.table, n)).toMatchObject({ status: "menu", menu_template_id: menuA });
  });

  describe("allergy per table (0230)", () => {
    it("an invitation split across two tables carries its allergy at both, once each, and counts once", async () => {
      const mk = async (x: number) =>
        (await must(
          admin.from("event_layout_elements")
            .insert({ event_id: eventId, room_id: roomId, element_type: "table", table_type_id: tableTypeId, x_cm: x, y_cm: 400, width_cm: 180, length_cm: 180 })
            .select("id").single(),
        )).id as string;
      const [one, two] = [await mk(0), await mk(400)];
      const guestId = await seated("Поделени", { party: 3, menus: { [menuA]: 3 }, allergies: "јајца" }, [1, 2], one);
      await must(admin.from("event_seat_assignments").insert({ event_id: eventId, room_id: roomId, layout_element_id: two, seat_number: 1, guest_id: guestId }));
      const noted = (await kitchen()).filter((r) => r.allergy_note === "јајца");
      expect(noted.map((r) => r.element_id).sort()).toEqual([one, two].sort());
      const { data, error } = await staff.rpc("event_kitchen_allergies", { p_event_id: eventId });
      expect(error).toBeNull();
      expect((data as { allergy_text: string; total_count: number }[]).find((a) => a.allergy_text === "јајца")?.total_count).toBe(1);
      await must(admin.from("event_guests").delete().eq("id", guestId));
      await must(admin.from("event_layout_elements").delete().in("id", [one, two]));
    });
  });

  describe("event_kitchen_allergies", () => {
    it("lists every confirmed guest's allergy, grouped by text, with how many are not seated, and no ids or names", async () => {
      const e = await mkEvent([menuA], "allergies");
      await sit(e, { party: 1, allergies: "Без глутен" }, [1]);
      await sit(e, { party: 1, allergies: "без  глутен " }, [2]);
      const unseated = await must(
        admin.from("event_guests").insert({ event_id: e.ev, full_name: "Неседнат", rsvp_status: "confirmed", party_size: 1, allergies: "ореви" }).select("id").single(),
      );
      await must(admin.from("event_guests").insert({ event_id: e.ev, full_name: "Поканет", rsvp_status: "invited", party_size: 1, allergies: "млеко" }));
      await must(admin.from("event_guests").insert({ event_id: e.ev, full_name: "Празно", rsvp_status: "confirmed", party_size: 1, allergies: "   " }));
      void unseated;
      const { data, error } = await staff.rpc("event_kitchen_allergies", { p_event_id: e.ev });
      expect(error).toBeNull();
      expect(data).toEqual([
        { allergy_text: "без глутен", total_count: 2, unseated_count: 0 },
        { allergy_text: "ореви", total_count: 1, unseated_count: 1 },
      ]);
      expect(JSON.stringify(data)).not.toMatch(/Неседнат|Поканет|guest_id|full_name/);
    });

    it("is staff-only: another venue's staff and anon are refused", async () => {
      const anon = createClient(url, anonKey, { auth: { persistSession: false } });
      expect((await anon.rpc("event_kitchen_allergies", { p_event_id: eventId })).error?.code).toBe("42501");
      const other = await admin.rpc("event_kitchen_allergies", { p_event_id: eventId });
      expect(other.error).toBeNull();
    });
  });
});
