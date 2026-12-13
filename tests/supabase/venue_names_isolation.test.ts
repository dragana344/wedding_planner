import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// 0210: the venue (restaurant) never learns who the guests are. Whatever
// surface venue staff touch — RPCs, direct selects, embeds — a sentinel placed
// in every name-carrying field must never come back. A refused select
// (42501) counts as closed too. The server (service role, the couple's side)
// keeps the names.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

const RUN = `namesiso-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PASSWORD = "names-isolation-password-123";
const NAME = "SENTINEL_NAME_X";
const SEATNAME = "SENTINEL_SEATNAME";
const PHONE = "SENTINEL_PHONE_070123456";
const EMAIL_S = "sentinel_mail_x@sentinel.test";
const COMMENT = "SENTINEL_COMMENT_X";
const NOTE = "SENTINEL_NOTE_X";
const SENTINELS = [NAME, SEATNAME, PHONE, EMAIL_S, COMMENT, NOTE, "SENTINEL_"];

interface Fixture { venueId: string; roomId: string; eventId: string; tableId: string; guestId: string; menuId: string; userId: string; email: string }
let A: Fixture;
let B: Fixture;
let staffA: SupabaseClient;
let staffB: SupabaseClient;
let anon: SupabaseClient;
const createdUsers: string[] = [];

async function must<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

async function fixture(tag: string): Promise<Fixture> {
  const venue = await must(admin.from("venues").insert({ name: `${RUN} ${tag}` }).select("id").single());
  const room = await must(admin.from("rooms").insert({ venue_id: venue.id, name: `Сала ${tag}` }).select("id").single());
  const tt = await must(
    admin.from("table_types").insert({ room_id: room.id, name: "Round 4", shape: "round", seats: 4, width_cm: 150, length_cm: 150, quantity: 5 }).select("id").single(),
  );
  const menu = await must(admin.from("menu_templates").insert({ venue_id: venue.id, name: "Класично" }).select("id").single());
  const event = await must(
    admin.from("events").insert({ venue_id: venue.id, couple_names: `${RUN} ${tag}`, event_date: "2027-09-01" }).select("id").single(),
  );
  await must(admin.from("event_rooms").insert({ event_id: event.id, room_id: room.id }));
  await must(admin.from("event_menu_templates").insert({ event_id: event.id, menu_template_id: menu.id }));
  const table = await must(
    admin.from("event_layout_elements")
      .insert({ event_id: event.id, room_id: room.id, element_type: "table", table_type_id: tt.id, x_cm: 0, y_cm: 0, width_cm: 150, length_cm: 150 })
      .select("id").single(),
  );
  const guest = await must(
    admin.from("event_guests")
      .insert({
        event_id: event.id, full_name: NAME, phone: PHONE, email: EMAIL_S, rsvp_status: "confirmed", party_size: 2,
        rsvp_comment: COMMENT, notes: NOTE, allergies: "без глутен", household_names: [NAME],
      })
      .select("id").single(),
  );
  await must(admin.from("event_guest_menu_counts").insert({ guest_id: guest.id, menu_template_id: menu.id, count: 2 }));
  await must(
    admin.from("event_rsvp_answers").insert({
      event_id: event.id, source: "personal", full_name: NAME, status: "confirmed", match: "personal", comment: COMMENT, phone: PHONE,
    }),
  );
  await must(
    admin.from("event_seat_assignments").insert([
      { event_id: event.id, room_id: room.id, layout_element_id: table.id, seat_number: 1, guest_id: guest.id },
      { event_id: event.id, room_id: room.id, layout_element_id: table.id, seat_number: 2, guest_id: guest.id },
      { event_id: event.id, room_id: room.id, layout_element_id: table.id, seat_number: 3, guest_name: SEATNAME },
    ]),
  );
  await must(
    admin.from("event_menu_submissions").insert({
      event_id: event.id, sent_by: "Невеста", counts: { [menu.id]: 2 }, menu_titles: { [menu.id]: "Класично" }, total: 2,
      allergy_summary: "Еден гостин без глутен",
      allergy_notes: [{ table: 1, guests: [{ guestName: NAME, text: "без глутен" }] }],
    }),
  );
  const snap = { elements: [{ label: "Маса" }], seats: [{ seat_number: 1, guest_name: NAME }, { seat_number: 3, guest_name: SEATNAME }] };
  await must(
    admin.from("events").update({
      layout_history: { [room.id]: { past: [snap], future: [snap] } },
      seating_history: { [room.id]: { past: [snap], future: [] } },
    }).eq("id", event.id),
  );
  const email = `${RUN}-${tag.toLowerCase()}@test.local`;
  const { data: user, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  createdUsers.push(user.user!.id);
  await must(admin.from("venue_staff").insert({ user_id: user.user!.id, venue_id: venue.id }));
  return { venueId: venue.id, roomId: room.id, eventId: event.id, tableId: table.id, guestId: guest.id, menuId: menu.id, userId: user.user!.id, email };
}

async function signIn(email: string): Promise<SupabaseClient> {
  const c = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return c;
}

beforeAll(async () => {
  [A, B] = await Promise.all([fixture("A"), fixture("B")]);
  [staffA, staffB] = await Promise.all([signIn(A.email), signIn(B.email)]);
  anon = createClient(url, anonKey, { auth: { persistSession: false } });
}, 60_000);

afterAll(async () => {
  await staffA?.auth.signOut();
  await staffB?.auth.signOut();
  for (const id of createdUsers) await admin.auth.admin.deleteUser(id);
  await admin.from("venues").delete().in("id", [A?.venueId, B?.venueId].filter(Boolean));
});

/** What the caller got back, data and error alike, as one string. */
function dump(r: { data: unknown; error: unknown }): string {
  return JSON.stringify({ data: r.data, error: r.error });
}

function expectNoSentinel(label: string, r: { data: unknown; error: unknown }) {
  const text = dump(r);
  for (const s of SENTINELS) expect(text.includes(s), `${label} leaked ${s}: ${text.slice(0, 300)}`).toBe(false);
}

describe("venue staff never get guest names (0210)", () => {
  it("event_seat_list", async () => {
    const r = await staffA.rpc("event_seat_list", { p_event_id: A.eventId, p_room_id: A.roomId });
    expect(r.error).toBeNull();
    expect(r.data).toHaveLength(3);
    expect(r.data).toEqual([1, 2, 3].map((n) => ({ element_id: A.tableId, seat_number: n, guest_id: null, display_name: "Зафатено" })));
    expectNoSentinel("event_seat_list", r);
  });

  it("event_seat_guest_flags returns no rows", async () => {
    const r = await staffA.rpc("event_seat_guest_flags", { p_event_id: A.eventId });
    expect(r.error).toBeNull();
    expect(r.data).toEqual([]);
    expectNoSentinel("event_seat_guest_flags", r);
  });

  it("event_kitchen_seats", async () => {
    const r = await staffA.rpc("event_kitchen_seats", { p_event_id: A.eventId });
    expect(r.error).toBeNull();
    expect(r.data).toHaveLength(3);
    expectNoSentinel("event_kitchen_seats", r);
    // 0213: no per-seat 'declined' status ever reaches the venue (kitchen_tables.test.ts has a declined guest).
    expect((r.data as { status: string }[]).map((x) => x.status)).not.toContain("declined");
    // The allergy remark is the one place guest text may travel, nameless.
    expect((r.data as { allergy_note: string | null }[]).filter((x) => x.allergy_note === "без глутен")).toHaveLength(1);
  });

  it("event_layout_history_state tells undo/redo availability only", async () => {
    const r = await staffA.rpc("event_layout_history_state", { p_event_id: A.eventId, p_room_id: A.roomId });
    expect(r.error).toBeNull();
    expect(r.data).toEqual([{ can_undo: true, can_redo: true }]);
    expectNoSentinel("event_layout_history_state", r);
    const other = await staffA.rpc("event_layout_history_state", { p_event_id: A.eventId, p_room_id: B.roomId });
    expect(other.data).toEqual([{ can_undo: false, can_redo: false }]);
  });

  it("direct selects of event_seat_assignments: * and the name columns are refused; the rest has no names", async () => {
    for (const cols of ["*", "guest_name", "guest_id", "id, guest_name"]) {
      const r = await staffA.from("event_seat_assignments").select(cols).eq("event_id", A.eventId);
      expect(r.error?.code, cols).toBe("42501");
      expectNoSentinel(`event_seat_assignments ${cols}`, r);
    }
    const ok = await staffA.from("event_seat_assignments").select("id, event_id, room_id, layout_element_id, seat_number").eq("event_id", A.eventId);
    expect(ok.error).toBeNull();
    expect(ok.data).toHaveLength(3);
    expectNoSentinel("event_seat_assignments safe columns", ok);
  });

  it("event_menu_submissions: allergy_notes and * are refused; the numbers and the couple's summary stay", async () => {
    for (const cols of ["*", "allergy_notes", "id, allergy_notes"]) {
      const r = await staffA.from("event_menu_submissions").select(cols).eq("event_id", A.eventId);
      expect(r.error?.code, cols).toBe("42501");
      expectNoSentinel(`event_menu_submissions ${cols}`, r);
    }
    const ok = await staffA
      .from("event_menu_submissions")
      .select("id, event_id, sent_at, sent_by, counts, menu_titles, total, seen_at, seen_by, source, unanswered, allergy_summary, no_meal_count, estimated_counts, estimated_total, estimated_people")
      .eq("event_id", A.eventId);
    expect(ok.error).toBeNull();
    expect(ok.data).toHaveLength(1);
    expect((ok.data as { allergy_summary: string }[])[0].allergy_summary).toBe("Еден гостин без глутен");
    expectNoSentinel("event_menu_submissions safe columns", ok);
    // Through an embed on events too.
    const embed = await staffA.from("events").select("id, event_menu_submissions(id, total, allergy_notes)").eq("id", A.eventId);
    expect(embed.error?.code).toBe("42501");
    const embedOk = await staffA.from("events").select("id, event_menu_submissions(id, total, allergy_summary)").eq("id", A.eventId);
    expect(embedOk.error).toBeNull();
    expectNoSentinel("events embed", embedOk);
  });

  it("events: layout_history / seating_history / * are refused; the visible columns have no names", async () => {
    for (const cols of ["*", "layout_history", "seating_history", "id, layout_history", "id, seating_history"]) {
      const r = await staffA.from("events").select(cols).eq("id", A.eventId);
      expect(r.error?.code, cols).toBe("42501");
      expectNoSentinel(`events ${cols}`, r);
    }
    const ok = await staffA
      .from("events")
      .select("id, venue_id, couple_names, event_date, guest_count_estimate, layout_undo_snapshot, start_time, end_time, status, event_type, seating_draft, seating_draft_undo, seating_confirmed_at, seating_rev, seating_mode, seating_baseline, seating_self_edit_enabled, rsvp_deadline")
      .eq("id", A.eventId);
    expect(ok.error).toBeNull();
    expectNoSentinel("events visible columns", ok);
  });

  it("event_guests, event_guest_menu_counts, event_rsvp_answers are not readable at all", async () => {
    for (const table of ["event_guests", "event_guest_menu_counts", "event_rsvp_answers"]) {
      const r = await staffA.from(table).select("*");
      expect((r.data ?? []).length, table).toBe(0);
      expectNoSentinel(table, r);
    }
  });

  it("audit_log: guest-answer rows (target_id = a guest's id) are not readable by staff; ordinary rows are", async () => {
    const stamp = new Date().toISOString();
    await must(
      admin.from("audit_log").insert([
        { actor_type: "guest", action: "public_rsvp", venue_id: A.venueId, event_id: A.eventId, target_id: A.guestId, details: { new_status: "confirmed" }, occurred_at: stamp },
        { actor_type: "couple", action: "couple_rsvp_recorded", venue_id: A.venueId, event_id: A.eventId, target_id: A.guestId, details: { new_status: "declined" }, occurred_at: stamp },
        { actor_type: "couple", action: "rsvp_answer_resolved", venue_id: A.venueId, event_id: A.eventId, target_id: A.guestId, details: {}, occurred_at: stamp },
        { actor_type: "staff", action: "room_updated", venue_id: A.venueId, event_id: A.eventId, target_id: A.roomId, details: {}, occurred_at: stamp },
      ]),
    );
    // Control: the rows exist and the server reads them, so the staff result below is not an empty-table accident.
    const server = await admin.from("audit_log").select("action, target_id").eq("venue_id", A.venueId).eq("target_id", A.guestId);
    expect((server.data ?? []).map((r) => r.action).sort()).toEqual(["couple_rsvp_recorded", "public_rsvp", "rsvp_answer_resolved"]);
    const own = await staffA.from("audit_log").select("action, target_id, details").eq("venue_id", A.venueId);
    expect(own.error).toBeNull();
    expect((own.data ?? []).some((r) => r.action === "room_updated")).toBe(true); // ordinary rows stay readable
    expect((own.data ?? []).some((r) => ["public_rsvp", "couple_rsvp_recorded", "rsvp_answer_resolved"].includes(r.action as string))).toBe(false);
    expect(JSON.stringify(own.data)).not.toContain(A.guestId);
    const byGuest = await staffA.from("audit_log").select("action").eq("target_id", A.guestId);
    expect(byGuest.data ?? []).toEqual([]);
  });

  it("event_kitchen_allergies is nameless and staff-only", async () => {
    const r = await staffA.rpc("event_kitchen_allergies", { p_event_id: A.eventId });
    expect(r.error).toBeNull();
    expect(r.data).toEqual([{ allergy_text: "без глутен", total_count: 1, unseated_count: 0 }]);
    expectNoSentinel("event_kitchen_allergies", r);
    expect((await staffB.rpc("event_kitchen_allergies", { p_event_id: A.eventId })).error?.code).toBe("42501");
    expect((await anon.rpc("event_kitchen_allergies", { p_event_id: A.eventId })).error?.code).toBe("42501");
  });

  it("the server (service role, the couple's side) still sees the names", async () => {
    const list = await admin.rpc("event_seat_list", { p_event_id: A.eventId, p_room_id: A.roomId });
    expect(list.error).toBeNull();
    expect(dump(list)).toContain(NAME);
    expect(dump(list)).toContain(SEATNAME);
    expect((list.data as { guest_id: string | null }[]).some((x) => x.guest_id === A.guestId)).toBe(true);
    const flags = await admin.rpc("event_seat_guest_flags", { p_event_id: A.eventId });
    expect(flags.error).toBeNull();
    expect(flags.data).toEqual([{ guest_id: A.guestId, full_name: NAME, rsvp_status: "confirmed", party_size: 2, seats_taken: 2 }]);
    const sub = await admin.from("event_menu_submissions").select("allergy_notes").eq("event_id", A.eventId);
    expect(dump(sub)).toContain(NAME);
    const ev = await admin.from("events").select("layout_history, seating_history").eq("id", A.eventId);
    expect(dump(ev)).toContain(NAME);
  });

  it("event_kitchen_seats refuses another venue's staff and anon (42501)", async () => {
    expect((await staffB.rpc("event_kitchen_seats", { p_event_id: A.eventId })).error?.code).toBe("42501");
    expect((await staffA.rpc("event_kitchen_seats", { p_event_id: B.eventId })).error?.code).toBe("42501");
    expect((await anon.rpc("event_kitchen_seats", { p_event_id: A.eventId })).error?.code).toBe("42501");
    expect((await staffB.rpc("event_layout_history_state", { p_event_id: A.eventId, p_room_id: A.roomId })).error?.code).toBe("42501");
    expect((await anon.rpc("event_layout_history_state", { p_event_id: A.eventId, p_room_id: A.roomId })).error?.code).toBe("42501");
  });
});
