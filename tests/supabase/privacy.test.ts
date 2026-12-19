import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Client } from "pg";
import { randomUUID } from "crypto";
import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { exportEventData, exportVenueData } from "@/lib/privacy/export";
import { ERASED_COUPLE_NAMES, deleteVenueAccount, eraseEventPersonalData } from "@/lib/privacy/erase";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";
import { COLUMN_CLASSIFICATION } from "./privacy-classification";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { MANAGER_TOKEN_HEADER } from "@/lib/venue/manager-guard";

// DATA-005 / DATA-006 / DATA-007: export returns the subject's data and
// nobody else's; erasure and account deletion leave no personal data in the
// database or storage; every action writes an audit row without PII; the
// retention purge works with explicit periods.

// The venue privacy routes authenticate through the cookie-bound server
// client; here it is a supabase-js client signed in as the test's staff user.
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => session.client }));

import { GET as exportRoute } from "@/app/api/venue/privacy/export/route";
import { POST as eraseRoute } from "@/app/api/venue/privacy/erase-event/route";
import { POST as deleteRoute } from "@/app/api/venue/privacy/delete-account/route";

// Each test seeds whole events (rows + photos); give them room under a full suite run.
vi.setConfig({ testTimeout: 30_000 });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let db: Client;
const venuesToClean: string[] = [];
const usersToClean: string[] = [];

const png = () => new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" });

async function put(bucket: string, path: string) {
  const { error } = await admin.storage.from(bucket).upload(path, png(), { upsert: true });
  if (error) throw error;
}

async function objectExists(bucket: string, path: string): Promise<boolean> {
  const { rows } = await db.query("select 1 from storage.objects where bucket_id = $1 and name = $2", [bucket, path]);
  return rows.length > 0;
}

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw error;
  return data as NonNullable<T>;
}

type Venue = { venueId: string; roomId: string; name: string };

async function newVenue(tag: string): Promise<Venue> {
  const name = `Privacy Venue ${tag} ${stamp}`;
  const venue = await must(admin.from("venues").insert({ name }).select("id").single());
  venuesToClean.push(venue.id);
  const room = await must(admin.from("rooms").insert({ venue_id: venue.id, name: "Hall" }).select("id").single());
  return { venueId: venue.id, roomId: room.id, name };
}

/** Export/delete-account are owner-gated (Plan 2 Task 4) — a token for a
 * fresh owner manager of `venueId`, to attach as MANAGER_TOKEN_HEADER. */
async function ownerToken(venueId: string): Promise<string> {
  const managerId = (await must(admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Власник", p_password: "owner-pass-123", p_is_owner: true }))) as unknown as string;
  return (await createManagerElevation(venueId, managerId, "Власник", true)).token;
}

async function newStaff(venueIds: string[]): Promise<{ userId: string; email: string; client: SupabaseClient }> {
  const email = `privacy-${randomUUID()}@test.local`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: "test-password-123", email_confirm: true });
  if (error) throw error;
  usersToClean.push(data.user.id);
  for (const venueId of venueIds) await must(admin.from("venue_staff").insert({ user_id: data.user.id, venue_id: venueId }));
  const client = createClient(url, anonKey, { auth: { persistSession: false } });
  await client.auth.signInWithPassword({ email, password: "test-password-123" });
  return { userId: data.user.id, email, client };
}

type SeededEvent = {
  eventId: string; tag: string; invitationPath: string; oldInvitationPath: string; showcasePath: string; albumPath: string; greetingVideoPath: string; checklistId: string;
};

/** One event with a row in every personal-data table, each carrying `tag`. */
// Each seeded event its own half hour (06:00–17:00): a full event takes
// the whole hall for its span (0186), and these share one hall and day.
let seededCount = 0;
async function seedEvent(v: Venue, tag: string, eventDate = "2027-06-01"): Promise<SeededEvent> {
  const hour = String(6 + (seededCount++ % 11)).padStart(2, "0");
  const event = await must(
    admin
      .from("events")
      .insert({
        venue_id: v.venueId,
        couple_names: `Couple ${tag}`,
        event_date: eventDate,
        start_time: `${hour}:00`,
        end_time: `${hour}:30`,
        contact_email: `${tag}@couple.test`,
        contact_phone: `070-${tag}`,
        total_price: 1000,
        seating_draft: { [v.roomId]: [{ label: `Draft ${tag}` }] },
        seating_history: { [v.roomId]: { past: [{ elements: [], seats: [{ guest_name: `History ${tag}` }] }], future: [] } },
      })
      .select("id")
      .single(),
  );
  const eventId = event.id as string;
  await must(admin.from("event_rooms").insert({ event_id: eventId, room_id: v.roomId }));
  await must(admin.rpc("create_event_credentials", { p_event_id: eventId, p_username: `user-${tag}`, p_password: "long-enough-password" }));
  await must(admin.from("couple_sessions").insert({ token: `tok-${tag}`, event_id: eventId, expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  const guest = await must(
    admin.from("event_guests").insert({ event_id: eventId, full_name: `Guest ${tag}`, phone: `071-${tag}`, notes: `Allergy ${tag}` }).select("id").single(),
  );
  await must(admin.from("event_notes").insert({ event_id: eventId, title: `Note ${tag}`, content: `Content ${tag}` }));
  await must(admin.from("event_agenda_items").insert({ event_id: eventId, title: `Agenda ${tag}`, sort_order: 0, photo_path: `${eventId}/agenda/photo-${tag}.png` }));
  await must(admin.from("event_locations").insert({ event_id: eventId, label: `Home ${tag}`, address: `Street ${tag}` }));
  const budget = await must(admin.from("event_budget_items").insert({ event_id: eventId, category: "other", name: `Vendor ${tag}`, paid_amount: 10 }).select("id").single());
  // 0201: a second payment on the item (the paid_amount above already became its first).
  await must(admin.from("event_budget_payments").insert({ item_id: budget.id, event_id: eventId, amount: 5, paid_by: `Payer ${tag}`, note: `Receipt ${tag}` }));
  const checklist = await must(admin.from("event_checklist_items").insert({ event_id: eventId, title: `Task ${tag}` }).select("id").single());
  await must(admin.from("event_checklist_subtasks").insert({ checklist_item_id: checklist.id, title: `Subtask ${tag}` }));
  const menu = await must(admin.from("menu_templates").insert({ venue_id: v.venueId, name: `Menu ${tag}` }).select("id").single());
  await must(admin.from("event_menu_templates").insert({ event_id: eventId, menu_template_id: menu.id }));
  await must(admin.from("event_guest_menu_counts").insert({ guest_id: guest.id, menu_template_id: menu.id, count: 1 }));
  await must(
    admin.from("event_menu_submissions").insert({
      event_id: eventId, sent_by: "Младенците", counts: { [menu.id]: 1 }, menu_titles: { [menu.id]: `Menu ${tag}` }, total: 1,
      seen_at: new Date().toISOString(), seen_by: `Manager ${tag}`,
      allergy_summary: `Gluten ${tag}`, allergy_notes: [{ guestName: `Guest ${tag}`, text: `Gluten ${tag}` }], allergy_key: `key-${tag}`,
    }),
  );
  const tableType = await must(
    admin.from("table_types").insert({ room_id: v.roomId, name: `Round ${tag}`, shape: "round", seats: 8, width_cm: 150, length_cm: 150, quantity: 1 }).select("id").single(),
  );
  const table = await must(
    admin.from("event_layout_elements").insert({
      event_id: eventId, room_id: v.roomId, element_type: "table", table_type_id: tableType.id, x_cm: 0, y_cm: 0, width_cm: 100, length_cm: 100,
      label: `Table ${tag}`,
    }).select("id").single(),
  );
  // The couple's draft names this table, so it is seatable (0072: draft wins).
  await must(
    admin.from("events")
      .update({ seating_draft: { [v.roomId]: [{ id: table.id, element_type: "table", table_type_id: tableType.id, label: `Draft ${tag}` }] } })
      .eq("id", eventId),
  );
  await must(
    admin.from("event_seat_assignments").insert({
      event_id: eventId, room_id: v.roomId, layout_element_id: table.id, seat_number: 1, guest_name: `Seated ${tag}`,
    }),
  );

  const invitationPath = `${eventId}-2.png`;
  const oldInvitationPath = `${eventId}-1.png`; // replaced earlier: no row points at it
  const showcasePath = `${v.venueId}/${eventId}-1.png`;
  await put("invitation-photos", invitationPath);
  await put("invitation-photos", oldInvitationPath);
  await put("event-showcase-photos", showcasePath);
  await must(
    admin.from("event_invitations").insert({
      event_id: eventId, template_id: "classic", public_slug: `priv-${tag}-${stamp}`, message: `Welcome ${tag}`, photo_path: invitationPath,
    }),
  );
  await must(admin.from("event_showcase_photos").insert({ event_id: eventId, photo_path: showcasePath }));

  // Guests' album (Session 4): token, one photo with its file, one greeting.
  const albumPath = `${eventId}/photos/1.png`;
  await put("event-media", albumPath);
  await must(admin.from("event_albums").insert({ event_id: eventId, public_token: `album-${tag}-${stamp}`.padEnd(24, "x") }));
  await must(
    admin.from("event_photos").insert({
      event_id: eventId, storage_path: albumPath, bytes: 8, mime: "image/png", uploader_name: `Uploader ${tag}`, consent_at: new Date().toISOString(),
    }),
  );
  // A greeting with a video, so a signed link would have been made for it before.
  const greetingVideoPath = `${eventId}/greetings/1.mp4`;
  await put("event-media", greetingVideoPath);
  await must(
    admin.from("event_greetings").insert({
      event_id: eventId, first_name: "Greeter", last_name: tag, message: `Greeting ${tag}`, video_path: greetingVideoPath, video_bytes: 8,
    }),
  );
  return { eventId, tag, invitationPath, oldInvitationPath, showcasePath, albumPath, greetingVideoPath, checklistId: checklist.id };
}

/** The venue's export holds nothing that identifies a guest: no list, answers, per-guest menu picks, seat names, allergy texts. */
function expectNoGuestData(data: unknown, e: { tag: string }) {
  const json = JSON.stringify(data);
  for (const text of [`Guest ${e.tag}`, `Allergy ${e.tag}`, `Seated ${e.tag}`, `Gluten ${e.tag}`, `071-${e.tag}`, `key-${e.tag}`, "allergy_notes", "allergy_summary", "allergy_key", "guest_id"]) {
    expect(json, text).not.toContain(text);
  }
  const events = (data as { events: { guests: unknown[]; rsvp_answers: unknown[]; seat_assignments: unknown[] }[] }).events;
  for (const ev of events) {
    expect(ev.guests).toEqual([]);
    expect(ev.rsvp_answers).toEqual([]);
    expect(ev.seat_assignments).toEqual([]);
  }
}

/** The venue's export holds none of the couples' planning content: no notes, budget, payments, checklist, agenda, locations, invitation (text, photo), co-organizers. */
function expectNoPlanningData(data: unknown, e: { tag: string; invitationPath: string }) {
  const json = JSON.stringify(data);
  for (const text of [
    `Content ${e.tag}`, `Note ${e.tag}`, `Agenda ${e.tag}`, `Home ${e.tag}`, `Street ${e.tag}`, `Vendor ${e.tag}`, `Payer ${e.tag}`, `Receipt ${e.tag}`, `Subtask ${e.tag}`,
    `Welcome ${e.tag}`, e.invitationPath, "invitation-photos", `photo-${e.tag}`, `co-${e.tag}`,
  ]) {
    expect(json, text).not.toContain(text);
  }
  const events = (data as { events: Record<string, unknown>[] }).events;
  for (const ev of events) {
    for (const key of ["notes", "agenda", "locations", "budget", "checklist", "co_organizers"]) expect(ev[key], key).toEqual([]);
    expect(ev.invitation).toBeNull();
  }
}

/** The export holds nothing of the guests' album or greetings: no keys, rows, file paths, texts or signed links. */
function expectNoGuestMedia(data: unknown, e: { tag: string; albumPath: string; greetingVideoPath: string }) {
  const json = JSON.stringify(data);
  expect(json).not.toContain('"album_photos"');
  expect(json).not.toContain('"greetings"');
  for (const text of [e.albumPath, e.greetingVideoPath, `Uploader ${e.tag}`, `Greeting ${e.tag}`, "event-media", "/object/sign/", "token="]) {
    expect(json, text).not.toContain(text);
  }
}

async function auditRows(filter: Record<string, string>) {
  let q = admin.from("audit_log").select("*");
  for (const [k, v] of Object.entries(filter)) q = q.eq(k, v);
  return (await q).data ?? [];
}

/** Rows of every classified table that still hold personal/secret values for the event. */
async function remainingPersonalData(eventId: string, checklistId: string): Promise<string[]> {
  const leftovers: string[] = [];
  for (const [table, columns] of Object.entries(COLUMN_CLASSIFICATION)) {
    // audit_log is append-only (0042) and deliberately excluded from erasure
    // everywhere else in this file (see the venue-account-deletion test
    // below) — manager_name (0133) is personal but, like actor_id, is never
    // nulled, by the same design.
    if (table === "audit_log") continue;
    const sensitive = Object.entries(columns)
      .filter(([, c]) => c === "personal" || c === "secret")
      .map(([name]) => name);
    if (sensitive.length === 0) continue;
    let where: string;
    let param = eventId;
    if (table === "events") where = "id = $1";
    else if ("event_id" in columns) where = "event_id = $1";
    else if ("checklist_item_id" in columns) {
      where = "checklist_item_id = $1";
      param = checklistId;
    } else continue;
    const notEmpty = sensitive
      .map((c) => {
        if (table === "events" && c === "couple_names") return `couple_names <> '${ERASED_COUPLE_NAMES}'`;
        if (table === "events" && (c.startsWith("seating_draft") || c.endsWith("_history"))) return `${c} <> '{}'::jsonb`;
        return `${c} is not null`;
      })
      .join(" or ");
    const { rows } = await db.query(`select count(*)::int as n from public.${table} where ${where} and (${notEmpty})`, [param]);
    if (rows[0].n > 0) leftovers.push(table);
  }
  return leftovers;
}

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await db.connect();
});

afterAll(async () => {
  for (const id of usersToClean) await admin.auth.admin.deleteUser(id);
  await admin.from("venues").delete().in("id", venuesToClean);
  await admin.from("contact_submissions").delete().like("email", `%-${stamp}@privacy.test`);
  await drainStorageCleanupQueue();
  await db.end();
});

describe("export (DATA-005)", () => {
  it("returns the venue's personal data, and no other venue's, with no secrets", async () => {
    const a = await newVenue("A");
    const b = await newVenue("B");
    const staff = await newStaff([a.venueId]);
    const eventA = await seedEvent(a, `ea${stamp}`);
    await seedEvent(b, `eb${stamp}`);
    await must(
      admin.from("reservations").insert({
        venue_id: a.venueId, room_id: a.roomId, guest_name: `Booker ${stamp}`, phone: "072", date: "2027-01-01", start_time: "19:00",
        party_size: 2,
      }),
    );

    await must(admin.from("events").update({ price_per_guest: 1500, contracted_guests: 120 }).eq("id", eventA.eventId));
    const type = await must(admin.from("table_types").insert({ room_id: a.roomId, name: "Округла", shape: "round", seats: 8, width_cm: 150, length_cm: 150, quantity: 2 }).select("id").single());
    await must(admin.from("room_layout_elements").insert({ room_id: a.roomId, element_type: "table", table_type_id: type.id, x_cm: 100, y_cm: 100, width_cm: 150, length_cm: 150, rotation_deg: 0 }));
    await must(
      admin.rpc("create_event_organizer", { p_event_id: eventA.eventId, p_full_name: `Organizer ${eventA.tag}`, p_email: `org-${eventA.tag}@couple.test`, p_phone: "", p_party: "", p_username: `co-${eventA.tag}`, p_password: "long-enough-password" }),
    );

    await must(admin.from("venues").update({ contact_email: `info-${stamp}@venue.test`, website: `https://venue-${stamp}.test` }).eq("id", a.venueId));
    const data = await exportVenueData(a.venueId, { actorId: staff.userId, managerName: "Горан" });
    const json = JSON.stringify(data);
    // 0215: the venue's own contact e-mail and website are the venue's data, so they are in its export.
    expect(data!.venue).toMatchObject({ contact_email: `info-${stamp}@venue.test`, website: `https://venue-${stamp}.test` });
    for (const text of [
      `Couple ${eventA.tag}`, `${eventA.tag}@couple.test`, `user-${eventA.tag}`,
      `Menu ${eventA.tag}`, `Manager ${eventA.tag}`, `Table ${eventA.tag}`, eventA.showcasePath,
      `Booker ${stamp}`, staff.email, a.name,
    ]) {
      expect(json, text).toContain(text);
    }
    // The couples' planning content is theirs alone: the venue's staff cannot see it in the panel, so the owner's export is no back door to it.
    expectNoPlanningData(data, eventA);
    expect(json).not.toContain(`co-${eventA.tag}`);
    // The venue has no access to the guests' album and greetings, so the export
    // carries neither their rows nor links (signed or not) to their files.
    expectNoGuestMedia(data, eventA);
    // The guests are the couples' data: nothing identifying them is in the venue's export,
    // only the note saying so and the sums per menu.
    expectNoGuestData(data, eventA);
    // The halls with their tables, so the ids in the bookings and events can be read (T1.3).
    expect(data!.rooms).toEqual([
      expect.objectContaining({ id: a.roomId, name: "Hall", table_types: expect.arrayContaining([expect.objectContaining({ name: "Округла", seats: 8 })]), tables: [expect.objectContaining({ number: 1 })] }),
    ]);
    expect(data!.events[0].event).toEqual(expect.objectContaining({ price_per_guest: 1500, contracted_guests: 120, event_rooms: [{ room_id: a.roomId }] }));
    // What the venue records itself stays: the event row with its prices.
    expect(data!.events[0].event).toEqual(expect.objectContaining({ id: eventA.eventId, couple_names: `Couple ${eventA.tag}` }));
    expect(data!.events[0].guest_menu_counts).toEqual([
      { event_id: eventA.eventId, menu_template_id: expect.any(String), count: 1, menu_templates: { name: `Menu ${eventA.tag}` } },
    ]);
    expect(data!.events[0].menu_submissions).toEqual([expect.objectContaining({ total: 1, seen_by: `Manager ${eventA.tag}` })]);
    expect(json).not.toContain(`eb${stamp}`);
    expect(json).not.toContain(b.name);
    expect(json).not.toContain("password_hash");
    expect(json).not.toContain("layout_lock_password_hash");
    expect(json).not.toContain(`tok-${eventA.tag}`);
    expect(json).not.toMatch(/\$2[aby]\$/); // no bcrypt hash anywhere
    // A personal invite link opens that guest's RSVP, so it is a secret too.
    const { data: guests } = await admin.from("event_guests").select("invite_token").eq("event_id", eventA.eventId);
    expect(guests!.length).toBeGreaterThan(0);
    for (const g of guests!) expect(json).not.toContain(g.invite_token);
    expect(json).not.toContain("invite_token");
    expect(data!.note_guest_data).toContain("младенците");
    expect(data!.note_guest_data).toContain("планирањето");

    const [row] = await auditRows({ venue_id: a.venueId, action: "privacy_export" });
    expect(row).toMatchObject({ actor_type: "staff", actor_id: staff.userId, manager_name: "Горан" });
    expect(JSON.stringify(row)).not.toContain(eventA.tag);
  });

  it("exports a couple's tickets that went to the venue (0206), not their tickets to the platform or the venue's own", async () => {
    const v = await newVenue("T");
    const e = await seedEvent(v, `tk${stamp}`);
    const ticket = (problem: string, extra: Record<string, unknown>) =>
      must(
        admin
          .from("support_tickets")
          .insert({ venue_id: v.venueId, name: "Ана", problem, description: `Desc ${problem}`, ...extra })
          .select("id")
          .single(),
      );
    const routed = await ticket(`Routed ${stamp}`, { event_id: e.eventId, submitted_by: "couple", routed_to: "venue" });
    await ticket(`Forwarded ${stamp}`, {
      event_id: e.eventId, submitted_by: "couple", routed_to: "admin", forwarded_at: new Date().toISOString(), forwarded_by: `Fwd ${stamp}`,
    });
    await ticket(`Legacy ${stamp}`, { event_id: e.eventId, submitted_by: "couple" });
    await ticket(`Own ${stamp}`, { submitted_by: "venue" });
    await must(admin.from("support_ticket_messages").insert({ ticket_id: routed.id, author: "venue", author_name: `Answerer ${stamp}`, body: `Answer ${stamp}` }));

    const data = await exportVenueData(v.venueId);
    const tickets = data!.events.find((x) => x.event.id === e.eventId)!.support_tickets;
    expect(tickets.map((t) => t.problem).sort()).toEqual([`Forwarded ${stamp}`, `Routed ${stamp}`]);
    expect(tickets.find((t) => t.id === routed.id)!.messages).toEqual([
      expect.objectContaining({ author: "venue", author_name: `Answerer ${stamp}`, body: `Answer ${stamp}` }),
    ]);
    const json = JSON.stringify(data);
    expect(json).toContain(`Fwd ${stamp}`);
    expect(json).not.toContain(`Legacy ${stamp}`);
    expect(json).not.toContain(`Own ${stamp}`);
    expect(json).not.toContain("admin_user_id");
    expect(json).not.toContain("awaiting_admin");
  });

  it("exports one event without the venue's other events", async () => {
    const v = await newVenue("E");
    const one = await seedEvent(v, `one${stamp}`);
    await seedEvent(v, `two${stamp}`);
    const data = await exportEventData(one.eventId);
    const json = JSON.stringify(data);
    // Positive control: the couple-side export still holds the guests that the venue's export leaves out.
    expect(json).toContain(`Guest one${stamp}`);
    expect(json).toContain(`Seated one${stamp}`);
    expect(json).toContain(`Gluten one${stamp}`);
    expect(json).toContain(`Subtask one${stamp}`);
    // Positive control for the venue-export planning assertions: the same sentinels ARE here.
    for (const text of [`Content one${stamp}`, `Agenda one${stamp}`, `Street one${stamp}`, `Vendor one${stamp}`, `Payer one${stamp}`, `Receipt one${stamp}`, `Welcome one${stamp}`, one.invitationPath]) {
      expect(json, text).toContain(text);
    }
    expect(json).not.toContain(`two${stamp}`);
    // The same rule per event: no album or greetings, no links to their files.
    expectNoGuestMedia(data, one);
    expect(await exportEventData(randomUUID())).toBeNull();
  });
});

describe("event erasure (DATA-005)", () => {
  it("removes every personal value and file of the event, keeps the event row, and audits it", async () => {
    const v = await newVenue("X");
    const target = await seedEvent(v, `x${stamp}`);
    const other = await seedEvent(v, `y${stamp}`);
    const staff = await newStaff([v.venueId]);

    expect(await eraseEventPersonalData(target.eventId, { actorId: staff.userId })).toBe(true);

    expect(await remainingPersonalData(target.eventId, target.checklistId)).toEqual([]);
    const event = await must(admin.from("events").select("*").eq("id", target.eventId).single());
    expect(event).toMatchObject({ couple_names: ERASED_COUPLE_NAMES, event_date: "2027-06-01", total_price: 1000, contact_email: null });
    expect(event.personal_data_erased_at).not.toBeNull();
    expect((await admin.from("event_rooms").select("room_id").eq("event_id", target.eventId)).data).toHaveLength(1);
    expect((await admin.from("event_layout_elements").select("id").eq("event_id", target.eventId)).data).toHaveLength(1);

    expect(await objectExists("invitation-photos", target.invitationPath)).toBe(false);
    expect(await objectExists("invitation-photos", target.oldInvitationPath)).toBe(false);
    expect(await objectExists("event-showcase-photos", target.showcasePath)).toBe(false);
    expect(await objectExists("event-media", target.albumPath)).toBe(false);
    expect(await objectExists("event-media", target.greetingVideoPath)).toBe(false);

    // The other event is untouched.
    expect(await remainingPersonalData(other.eventId, other.checklistId)).toContain("event_guests");
    expect(await objectExists("invitation-photos", other.invitationPath)).toBe(true);
    expect(await objectExists("event-media", other.albumPath)).toBe(true);

    const rows = await auditRows({ event_id: target.eventId, action: "event_personal_data_erased" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_type: "staff", actor_id: staff.userId, venue_id: v.venueId, details: { reason: "request" } });
    expect(JSON.stringify(rows[0])).not.toContain(target.tag);
  });

  it("returns false for an unknown event", async () => {
    expect(await eraseEventPersonalData(randomUUID())).toBe(false);
  });

  it("anonymizes a mini-event's own linked reservation, keeping its table claim (Project B §1)", async () => {
    const v = await newVenue(`mini${stamp}`);
    const { data: event } = await admin
      .rpc("create_event_full", {
        p_venue_id: v.venueId,
        p_couple_names: `Mini Erase ${stamp}`,
        p_event_date: "2027-06-01",
        p_start_time: "18:00",
        p_end_time: "23:00",
        p_event_type: "birthday",
        p_status: "preparation",
        p_guest_count_estimate: 10,
        p_room_ids: [v.roomId],
        p_contact_email: "mini@example.mk",
        p_contact_email_2: null,
        p_contact_phone: "070 999 888",
        p_total_price: null,
        p_deposit_paid: null,
        p_username: `mini-erase-${stamp}`,
        p_password: "a-strong-password-1",
        p_menu_template_ids: null,
        p_seating_mode: "mini",
      })
      .single();
    const eventId = event as unknown as string;

    expect(await eraseEventPersonalData(eventId)).toBe(true);

    const reservation = await must(
      admin.from("reservations").select("venue_id, room_id, guest_name, phone, email, date").eq("event_id", eventId).single(),
    );
    expect(reservation).toMatchObject({ venue_id: v.venueId, room_id: v.roomId, guest_name: "Избришани податоци", phone: "", email: null, date: "2027-06-01" });
  });

  it("attributes the erasure to the manager who did it, when the gated route passes one (0133)", async () => {
    const v = await newVenue("ME");
    const target = await seedEvent(v, `me${stamp}`);
    expect(await eraseEventPersonalData(target.eventId, { managerName: "Ана" })).toBe(true);
    const rows = await auditRows({ event_id: target.eventId, action: "event_personal_data_erased" });
    expect(rows).toHaveLength(1);
    expect(rows[0].manager_name).toBe("Ана");
  });

  it("succeeds when seating is locked and a layout element carries a label (critical fix, migration 0049)", async () => {
    // Before 0049 added the "only-nulled" skip, this failed: erasure's own
    // `update event_layout_elements set label = null ...` (0043) tripped the
    // seating-lock entitlement check and aborted the whole erasure.
    const plan = await must(admin.from("plans").insert({ name: `Locked seating ${stamp}` }).select("id").single());
    // A feature_key absent from plan_features resolves disabled with limit 0
    // (Task 2.2's controller ruling), not unlimited — so max_active_events
    // must be explicitly enabled or the trigger refuses this fixture's own
    // event insert below (0 active events already >= a limit of 0).
    await must(admin.from("plan_features").insert({ plan_id: plan.id, feature_key: "max_active_events", enabled: true }));
    const v = await newVenue("LS");
    await must(admin.from("venues").update({ plan_id: plan.id }).eq("id", v.venueId));
    const event = await must(
      admin.from("events").insert({ venue_id: v.venueId, couple_names: `Locked ${stamp}`, event_date: "2027-06-01" }).select("id").single(),
    );
    // Unlock seating just long enough to create the labelled layout element,
    // as a couple would have while the feature was still enabled, then lock
    // it again before erasing.
    await must(admin.from("plan_features").insert({ plan_id: plan.id, feature_key: "seating", enabled: true }));
    const el = await must(
      admin
        .from("event_layout_elements")
        .insert({ event_id: event.id, room_id: v.roomId, element_type: "table", x_cm: 0, y_cm: 0, width_cm: 100, length_cm: 100, label: `Table ${stamp}` })
        .select("id")
        .single(),
    );
    await must(admin.from("plan_features").update({ enabled: false }).eq("plan_id", plan.id).eq("feature_key", "seating"));

    expect(await eraseEventPersonalData(event.id)).toBe(true);
    const after = await must(admin.from("event_layout_elements").select("label").eq("id", el.id).single());
    expect(after.label).toBeNull();

    await admin.from("venues").delete().eq("id", v.venueId);
    await admin.from("plans").delete().eq("id", plan.id);
  });
});

describe("venue account deletion (DATA-005)", () => {
  it("deletes the venue, all its data and files, and its staff logins, leaving other venues alone", async () => {
    const v = await newVenue("D");
    const keep = await newVenue("K");
    const onlyHere = await newStaff([v.venueId]);
    const otherVenueStaff = await newStaff([keep.venueId]);
    const kept = await seedEvent(keep, `k${stamp}`);
    const seeded = await seedEvent(v, `d${stamp}`);
    const menuPath = `${v.venueId}/dish-${stamp}.png`;
    await put("menu-item-photos", menuPath);
    const strayPath = `${v.venueId}/stray-${stamp}.png`; // no row points at it
    await put("event-showcase-photos", strayPath);
    await must(admin.from("menu_items").insert({ venue_id: v.venueId, tiers: ["special"], course: "main", name: "Photo dish", photo_path: menuPath }));
    await must(
      admin.from("reservations").insert({
        venue_id: v.venueId, room_id: v.roomId, guest_name: `Booker d${stamp}`, phone: "072", date: "2027-01-01", start_time: "19:00", party_size: 2,
      }),
    );

    expect(await deleteVenueAccount(v.venueId, { actorId: onlyHere.userId })).toBe(true);

    expect((await admin.from("venues").select("id").eq("id", v.venueId)).data).toEqual([]);
    for (const table of Object.keys(COLUMN_CLASSIFICATION)) {
      const cols = COLUMN_CLASSIFICATION[table];
      if ("venue_id" in cols && table !== "audit_log") {
        const { rows } = await db.query(`select count(*)::int as n from public.${table} where venue_id = $1`, [v.venueId]);
        expect(rows[0].n, table).toBe(0);
      }
      if ("event_id" in cols && table !== "audit_log") {
        const { rows } = await db.query(`select count(*)::int as n from public.${table} where event_id = $1`, [seeded.eventId]);
        expect(rows[0].n, table).toBe(0);
      }
    }
    const { rows: queued } = await db.query("select count(*)::int as n from public.storage_cleanup_queue where path like $1 or path like $2", [
      `${v.venueId}/%`, `${seeded.eventId}-%`,
    ]);
    expect(queued[0].n).toBe(0);
    for (const [bucket, path] of [
      ["invitation-photos", seeded.invitationPath],
      ["invitation-photos", seeded.oldInvitationPath],
      ["event-showcase-photos", seeded.showcasePath],
      ["event-showcase-photos", strayPath],
      ["menu-item-photos", menuPath],
    ]) {
      expect(await objectExists(bucket, path), `${bucket}/${path}`).toBe(false);
    }

    expect((await admin.auth.admin.getUserById(onlyHere.userId)).data.user).toBeNull();
    expect((await admin.auth.admin.getUserById(otherVenueStaff.userId)).data.user).not.toBeNull();
    expect((await admin.from("venue_staff").select("venue_id").eq("user_id", otherVenueStaff.userId)).data).toEqual([{ venue_id: keep.venueId }]);
    expect(await remainingPersonalData(kept.eventId, kept.checklistId)).toContain("event_guests");
    expect(await objectExists("invitation-photos", kept.invitationPath)).toBe(true);

    const rows = await auditRows({ venue_id: v.venueId, action: "venue_account_deleted" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_type: "staff", actor_id: onlyHere.userId, details: { events: 1, staff_accounts: 1 } });
    expect(JSON.stringify(rows[0])).not.toContain(v.name);
  });
});

describe("retention purge mechanism (DATA-007)", () => {
  it("erases events older than the guest-data period and deletes old contact messages", async () => {
    const v = await newVenue("R");
    // 100-year periods: only these deliberately ancient rows qualify, so the
    // shared local database's other data is never touched.
    const ancient = await seedEvent(v, `old${stamp}`, "1920-05-01");
    const recent = await seedEvent(v, `new${stamp}`, "1990-05-01");
    await must(admin.from("contact_submissions").insert({ name: "Old", email: `old-${stamp}@privacy.test`, message: "hi", created_at: "1920-01-01T00:00:00Z" }));
    await must(admin.from("contact_submissions").insert({ name: "New", email: `new-${stamp}@privacy.test`, message: "hi" }));

    const result = await must(admin.rpc("purge_expired_personal_data", { p_guest_data_months: 1200, p_contact_months: 1200 }));
    expect(result).toEqual({ events_erased: 1, contact_submissions_deleted: 1 });
    await drainStorageCleanupQueue();

    // 0170: a retention erasure keeps the organizer's names/contacts on the
    // event row (the venue's booking record) — everything else goes.
    expect(await remainingPersonalData(ancient.eventId, ancient.checklistId)).toEqual(["events"]);
    expect(await must(admin.from("events").select("couple_names, contact_email, seating_draft").eq("id", ancient.eventId).single())).toEqual({
      couple_names: `Couple ${ancient.tag}`, contact_email: `${ancient.tag}@couple.test`, seating_draft: {},
    });
    expect(await remainingPersonalData(recent.eventId, recent.checklistId)).toContain("event_guests");
    expect((await admin.from("contact_submissions").select("name").like("email", `%-${stamp}@privacy.test`)).data).toEqual([{ name: "New" }]);
    expect(await objectExists("invitation-photos", ancient.invitationPath)).toBe(false);

    const [erased] = await auditRows({ event_id: ancient.eventId, action: "event_personal_data_erased" });
    expect(erased).toMatchObject({ actor_type: "system", details: { reason: "retention" } });

    // Already-erased events are skipped on the next run.
    const again = await must(admin.rpc("purge_expired_personal_data", { p_guest_data_months: 1200, p_contact_months: 1200 }));
    expect(again).toEqual({ events_erased: 0, contact_submissions_deleted: 0 });
  });

  it("erases an event via the retention sweep even when seating is locked (critical fix, migration 0049)", async () => {
    const plan = await must(admin.from("plans").insert({ name: `Locked seating retention ${stamp}` }).select("id").single());
    // Same reason as the erasure test above: max_active_events must be
    // explicit or this fixture's own event insert is refused.
    await must(admin.from("plan_features").insert({ plan_id: plan.id, feature_key: "max_active_events", enabled: true }));
    const v = await newVenue("LR");
    await must(admin.from("venues").update({ plan_id: plan.id }).eq("id", v.venueId));
    const event = await must(
      admin.from("events").insert({ venue_id: v.venueId, couple_names: `Locked retention ${stamp}`, event_date: "1921-05-01" }).select("id").single(),
    );
    await must(admin.from("plan_features").insert({ plan_id: plan.id, feature_key: "seating", enabled: true }));
    const el = await must(
      admin
        .from("event_layout_elements")
        .insert({ event_id: event.id, room_id: v.roomId, element_type: "table", x_cm: 0, y_cm: 0, width_cm: 100, length_cm: 100, label: `Table ${stamp}` })
        .select("id")
        .single(),
    );
    await must(admin.from("plan_features").update({ enabled: false }).eq("plan_id", plan.id).eq("feature_key", "seating"));

    // >=1, not ===1: this sweep runs against the whole shared database (same
    // as the ancient/recent test above), so it may also catch other
    // deliberately 100+-year-old fixtures. What matters here is this event
    // specifically got through the lock unharmed.
    const result = await must(admin.rpc("purge_expired_personal_data", { p_guest_data_months: 1200, p_contact_months: 1200 }));
    expect((result as { events_erased: number }).events_erased).toBeGreaterThanOrEqual(1);

    const after = await must(admin.from("event_layout_elements").select("label").eq("id", el.id).single());
    expect(after.label).toBeNull();
    const erasedEvent = await must(admin.from("events").select("personal_data_erased_at").eq("id", event.id).single());
    expect(erasedEvent.personal_data_erased_at).not.toBeNull();

    await admin.from("venues").delete().eq("id", v.venueId);
    await admin.from("plans").delete().eq("id", plan.id);
  });

  it("rejects missing or non-positive periods", async () => {
    expect((await admin.rpc("purge_expired_personal_data", { p_guest_data_months: 0, p_contact_months: 24 })).error).not.toBeNull();
    expect((await admin.rpc("purge_expired_personal_data", { p_guest_data_months: 12, p_contact_months: null })).error).not.toBeNull();
  });

  it("is callable by neither anon nor signed-in staff (nor are the erasure functions)", async () => {
    const v = await newVenue("P");
    const staff = await newStaff([v.venueId]);
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    for (const client of [anon, staff.client]) {
      expect((await client.rpc("purge_expired_personal_data", { p_guest_data_months: 1200, p_contact_months: 1200 })).error).not.toBeNull();
      expect((await client.rpc("delete_venue_account", { p_venue_id: v.venueId })).error).not.toBeNull();
      expect((await client.rpc("erase_event_personal_data", { p_event_id: randomUUID() })).error).not.toBeNull();
    }
    expect((await admin.from("venues").select("id").eq("id", v.venueId)).data).toHaveLength(1);
  });
});

describe("venue privacy routes (DATA-006)", () => {
  const post = (path: string, body: unknown) =>
    new NextRequest(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("refuse callers who are not signed-in staff", async () => {
    session.client = createClient(url, anonKey, { auth: { persistSession: false } });
    expect((await exportRoute(new NextRequest("http://localhost/api/venue/privacy/export"))).status).toBe(401);
    expect((await eraseRoute(post("/api/venue/privacy/erase-event", { event_id: randomUUID(), confirm: "x" }), { params: {} })).status).toBe(401);
    expect((await deleteRoute(post("/api/venue/privacy/delete-account", { confirm: "x" }), { params: {} })).status).toBe(401);
  });

  it("export downloads the caller's venue as a JSON attachment", async () => {
    const v = await newVenue("RE");
    const staff = await newStaff([v.venueId]);
    const seeded = await seedEvent(v, `re${stamp}`);
    session.client = staff.client;
    const token = await ownerToken(v.venueId);
    const res = await exportRoute(new NextRequest("http://localhost/api/venue/privacy/export", { headers: { [MANAGER_TOKEN_HEADER]: token } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="podatoci-\d{4}-\d{2}-\d{2}\.json"$/);
    const body = await res.json();
    expect(body.venue.id).toBe(v.venueId);
    // The guests are the couples' data: the owner's export does not carry them (the couple-side export does, see above).
    expect(JSON.stringify(body)).not.toContain(`Guest ${seeded.tag}`);
    expectNoGuestData(body, seeded);
    expect(JSON.stringify(body)).toContain(`Couple ${seeded.tag}`);
    const [row] = await auditRows({ venue_id: v.venueId, action: "privacy_export" });
    expect(row.manager_name).toBe("Власник");
  });

  it("erase-event needs the exact couple names and only works on the caller's own events", async () => {
    const v = await newVenue("RX");
    const other = await newVenue("RO");
    const staff = await newStaff([v.venueId]);
    const mine = await seedEvent(v, `rx${stamp}`);
    const theirs = await seedEvent(other, `ro${stamp}`);
    session.client = staff.client;
    const token = await ownerToken(v.venueId);
    const postOwner = (path: string, body: unknown) =>
      new NextRequest(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", [MANAGER_TOKEN_HEADER]: token }, body: JSON.stringify(body) });

    const wrong = await eraseRoute(postOwner("/api/venue/privacy/erase-event", { event_id: mine.eventId, confirm: "couple rx" }), { params: {} });
    expect(wrong.status).toBe(400);
    const foreign = await eraseRoute(postOwner("/api/venue/privacy/erase-event", { event_id: theirs.eventId, confirm: `Couple ${theirs.tag}` }), { params: {} });
    expect(foreign.status).toBe(404);
    expect(await remainingPersonalData(theirs.eventId, theirs.checklistId)).toContain("event_guests");

    const ok = await eraseRoute(postOwner("/api/venue/privacy/erase-event", { event_id: mine.eventId, confirm: ` Couple ${mine.tag} ` }), { params: {} });
    expect(ok.status).toBe(200);
    expect(await remainingPersonalData(mine.eventId, mine.checklistId)).toEqual([]);
    const [row] = await auditRows({ event_id: mine.eventId, action: "event_personal_data_erased" });
    expect(row.manager_name).toBe("Власник");
  });

  it("delete-account needs the exact venue name", async () => {
    const v = await newVenue("RD");
    const staff = await newStaff([v.venueId]);
    session.client = staff.client;
    const token = await ownerToken(v.venueId);
    const postOwner = (path: string, body: unknown) =>
      new NextRequest(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", [MANAGER_TOKEN_HEADER]: token }, body: JSON.stringify(body) });

    const wrong = await deleteRoute(postOwner("/api/venue/privacy/delete-account", { confirm: v.name.toUpperCase() }), { params: {} });
    expect(wrong.status).toBe(400);
    expect((await admin.from("venues").select("id").eq("id", v.venueId)).data).toHaveLength(1);

    const ok = await deleteRoute(postOwner("/api/venue/privacy/delete-account", { confirm: v.name }), { params: {} });
    expect(ok.status).toBe(200);
    expect((await admin.from("venues").select("id").eq("id", v.venueId)).data).toEqual([]);
    expect((await admin.auth.admin.getUserById(staff.userId)).data.user).toBeNull();
  });
});
