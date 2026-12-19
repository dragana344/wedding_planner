// tests/supabase/couple-authz.test.ts
//
// TEST-002: cross-event authorization for every couple API route.
//
// Couple routes run on the service-role client (RLS bypassed), so the only
// thing keeping one couple out of another couple's data is each lib function
// scoping by the event id that proxy.ts puts in `x-couple-event-id`.
// This file calls every exported route handler directly as event A and
// throws event B's ids (and B's room) at it:
//
//   - event B's data is byte-for-byte unchanged afterwards (service-role
//     re-read of the event row and every event-owned table),
//   - no response to A ever contains B's data,
//   - each route still works for A's own rows (so a refusal is not vacuous).
//
// Both events live in the same venue, so the checks exercise event scoping,
// not venue scoping. Removing any `.eq("event_id", eventId)` filter from
// lib/couple/* makes one of these tests fail.
//
// A new route.ts under app/api/couple, or a new exported method, fails the
// coverage test until a case is added to ROUTES below.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { COUPLE_EVENT_HEADER, type RouteHandler } from "@/lib/api/handler";

import * as agendaRoute from "@/app/api/couple/agenda/route";
import * as agendaIdRoute from "@/app/api/couple/agenda/[id]/route";
import * as agendaPhotoRoute from "@/app/api/couple/agenda/[id]/photo/route";
import * as agendaPhotoConfirmRoute from "@/app/api/couple/agenda/[id]/photo/confirm/route";
import * as budgetRoute from "@/app/api/couple/budget/route";
import * as budgetIdRoute from "@/app/api/couple/budget/[id]/route";
import * as budgetPaymentsRoute from "@/app/api/couple/budget/[id]/payments/route";
import * as budgetPaymentIdRoute from "@/app/api/couple/budget/[id]/payments/[paymentId]/route";
import * as checklistRoute from "@/app/api/couple/checklist/route";
import * as checklistIdRoute from "@/app/api/couple/checklist/[id]/route";
import * as subtasksRoute from "@/app/api/couple/checklist/[id]/subtasks/route";
import * as subtaskIdRoute from "@/app/api/couple/checklist/[id]/subtasks/[subtaskId]/route";
import * as contactInfoRoute from "@/app/api/couple/contact-info/route";
import * as guestCountRoute from "@/app/api/couple/guest-count/route";
import * as themeRoute from "@/app/api/couple/theme/route";
import * as guestsRoute from "@/app/api/couple/guests/route";
import * as guestsIdRoute from "@/app/api/couple/guests/[id]/route";
import * as guestsSeatRoute from "@/app/api/couple/guests/[id]/seat/route";
import * as guestsGreetingsRoute from "@/app/api/couple/guests/[id]/greetings/route";
import * as guestsAnswersRoute from "@/app/api/couple/guests/[id]/answers/route";
import * as rsvpAnswersRoute from "@/app/api/couple/rsvp-answers/route";
import * as rsvpAnswerIdRoute from "@/app/api/couple/rsvp-answers/[id]/route";
import * as guestsExportRoute from "@/app/api/couple/guests/export/route";
import * as guestsExportXlsxRoute from "@/app/api/couple/guests/export/xlsx/route";
import * as guestsImportRoute from "@/app/api/couple/guests/import/route";
import * as guestsGroupRoute from "@/app/api/couple/guests/group/route";
import * as guestsSentRoute from "@/app/api/couple/guests/sent/route";
import * as guestsEmailRoute from "@/app/api/couple/guests/email/route";
import * as accountPasswordRoute from "@/app/api/couple/account/password/route";
import { hashSessionToken } from "@/lib/couple/session-hash";
import * as organizersRoute from "@/app/api/couple/organizers/route";
import * as organizersMeRoute from "@/app/api/couple/organizers/me/route";
import * as reminderRoute from "@/app/api/couple/reminder/route";
import * as reminderConfirmRoute from "@/app/api/couple/reminder/confirm/route";
import * as reminderSendNowRoute from "@/app/api/couple/reminder/send-now/route";
import * as invitationRoute from "@/app/api/couple/invitation/route";
import * as invitationPhotoRoute from "@/app/api/couple/invitation/photo/route";
import * as invitationPhotoConfirmRoute from "@/app/api/couple/invitation/photo/confirm/route";
import * as locationsRoute from "@/app/api/couple/locations/route";
import * as locationsIdRoute from "@/app/api/couple/locations/[id]/route";
import * as notesRoute from "@/app/api/couple/notes/route";
import * as notesIdRoute from "@/app/api/couple/notes/[id]/route";
import * as supportRoute from "@/app/api/couple/support/route";
import * as supportIdRoute from "@/app/api/couple/support/[id]/route";
import * as seatingConfirmRoute from "@/app/api/couple/seating/confirm/route";
import * as seatingElementsRoute from "@/app/api/couple/seating/elements/route";
import * as seatingElementIdRoute from "@/app/api/couple/seating/elements/[id]/route";
import * as seatingRevertRoute from "@/app/api/couple/seating/revert/route";
import * as seatingSeatsRoute from "@/app/api/couple/seating/seats/route";
import * as seatingSeatsMoveRoute from "@/app/api/couple/seating/seats/move/route";
import * as seatingRedoRoute from "@/app/api/couple/seating/redo/route";
import * as seatingHistoryRoute from "@/app/api/couple/seating/history/route";
import * as seatingGroupRoute from "@/app/api/couple/seating/group/route";
import * as seatingUndoRoute from "@/app/api/couple/seating/undo/route";
import * as seatingProposalsRoute from "@/app/api/couple/seating/proposals/route";
import * as seatingResetBaselineRoute from "@/app/api/couple/seating/reset-baseline/route";
import * as albumPhotosRoute from "@/app/api/couple/album/photos/route";
import * as albumPhotoIdRoute from "@/app/api/couple/album/photos/[id]/route";
import * as albumZipRoute from "@/app/api/couple/album/zip/route";
import * as downloadBookRoute from "@/app/api/couple/download/book/route";
import * as downloadTablesRoute from "@/app/api/couple/download/tables/route";
import * as downloadMediaRoute from "@/app/api/couple/download/media/route";
import * as greetingIdRoute from "@/app/api/couple/greetings/[id]/route";
import * as greetingDownloadRoute from "@/app/api/couple/greetings/[id]/download/route";
import * as greetingsZipRoute from "@/app/api/couple/greetings/zip/route";
import * as albumPhotoDownloadRoute from "@/app/api/couple/album/photos/[id]/download/route";
import * as menuNumbersRoute from "@/app/api/couple/menu-numbers/route";
import * as changesRoute from "@/app/api/couple/changes/route";
import * as changesSeenRoute from "@/app/api/couple/changes/seen/route";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

const RUN = `authz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
/** Planted in every text field of event B; must never appear in a response to A. */
const SECRET = `${RUN}-EVENT-B-SECRET`;

type Row = Record<string, unknown>;

interface EventFixture {
  eventId: string;
  roomId: string;
  guestId: string;
  budgetId: string;
  budgetPaymentId: string;
  checklistId: string;
  subtaskId: string;
  agendaIds: [string, string];
  locationId: string;
  noteId: string;
  supportTicketId: string;
  draftElementId: string;
  layoutElementId: string;
  /** Guests' album (Session 4): two photos and a greeting. */
  photoIds: [string, string];
  greetingId: string;
  /** 0179: a shared-link answer waiting in "Да се провери". */
  answerId: string;
}

let venueId: string;
let menuTemplateId: string;
let menuItemIds: [string, string];
let A: EventFixture;
let B: EventFixture;
let bSnapshot: Record<string, Row[]>;
const uploadedPhotoPaths: string[] = [];
const uploadedMediaPaths: string[] = [];

async function insert<T extends Row>(table: string, values: Row | Row[]): Promise<T[]> {
  const { data, error } = await admin.from(table).insert(values).select();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data as T[];
}

function draftElement(id: string, eventId: string, roomId: string, label: string, tableTypeId: string | null = null): Row {
  return {
    id,
    event_id: eventId,
    room_id: roomId,
    element_type: "table",
    table_type_id: tableTypeId,
    x_cm: 100,
    y_cm: 100,
    width_cm: 180,
    length_cm: 180,
    rotation_deg: 0,
    label,
  };
}

async function createEventFixture(tag: "A" | "B"): Promise<EventFixture> {
  const text = (s: string) => (tag === "B" ? `${s} ${SECRET}` : `${RUN} ${s} A`);
  const [room] = await insert<{ id: string }>("rooms", { venue_id: venueId, name: text("room") });
  await insert("room_layout_elements", {
    room_id: room.id,
    element_type: "stage",
    x_cm: 0,
    y_cm: 0,
    width_cm: 300,
    length_cm: 200,
    label: text("standard stage"),
  });
  const [event] = await insert<{ id: string }>("events", {
    venue_id: venueId,
    couple_names: text("couple"),
    event_date: "2027-09-01",
    guest_count_estimate: tag === "B" ? 77 : 10,
    contact_email: tag === "B" ? `${RUN}-b-secret@test.local` : null,
    contact_phone: tag === "B" ? SECRET : null,
    total_price: tag === "B" ? 12345 : null,
    checklist_seeded_at: new Date().toISOString(),
  });
  await insert("event_rooms", {
    event_id: event.id,
    room_id: room.id,
    layout_initialized_at: new Date().toISOString(),
  });

  const [tableType] = await insert<{ id: string }>("table_types", {
    room_id: room.id, name: text("round"), shape: "round", seats: 8, width_cm: 180, length_cm: 180, quantity: 4,
  });
  const draftElementId = crypto.randomUUID();
  const draft = { [room.id]: [draftElement(draftElementId, event.id, room.id, text("draft table"), tableType.id)] };
  const { error: draftError } = await admin
    .from("events")
    .update({
      seating_draft: draft,
      seating_draft_undo: draft,
      seating_confirmed_at: tag === "B" ? { [room.id]: "2027-01-01T00:00:00.000Z" } : {},
    })
    .eq("id", event.id);
  if (draftError) throw draftError;

  const [layout] = await insert<{ id: string }>("event_layout_elements", {
    event_id: event.id,
    room_id: room.id,
    element_type: "table",
    table_type_id: tableType.id,
    x_cm: 100,
    y_cm: 100,
    width_cm: 180,
    length_cm: 180,
    label: text("confirmed table"),
  });

  const [guest] = await insert<{ id: string }>("event_guests", { event_id: event.id, full_name: text("guest"), group_name: `${RUN} family` });
  // The room has a draft, so its tables are the seatable ones.
  await insert("event_seat_assignments", {
    event_id: event.id, room_id: room.id, layout_element_id: draftElementId, seat_number: 1, guest_id: guest.id,
  });
  const [budget] = await insert<{ id: string }>("event_budget_items", {
    event_id: event.id,
    category: "catering",
    name: text("budget"),
    estimated_amount: 1000,
    paid_amount: 100,
  });
  // 0201: a payment of its own on the item (the paid_amount above became another one).
  const [budgetPayment] = await insert<{ id: string }>("event_budget_payments", {
    item_id: budget.id,
    event_id: event.id,
    amount: 50,
    paid_by: tag === "B" ? "B payer" : "A payer",
    note: text("payment"),
  });
  const [checklist] = await insert<{ id: string }>("event_checklist_items", {
    event_id: event.id,
    title: text("task"),
  });
  const [subtask] = await insert<{ id: string }>("event_checklist_subtasks", {
    checklist_item_id: checklist.id,
    title: text("subtask"),
  });
  const agenda = await insert<{ id: string }>("event_agenda_items", [
    { event_id: event.id, title: text("agenda 1"), sort_order: 0 },
    { event_id: event.id, title: text("agenda 2"), sort_order: 1 },
  ]);
  const [location] = await insert<{ id: string }>("event_locations", { event_id: event.id, label: text("location") });
  const [note] = await insert<{ id: string }>("event_notes", {
    event_id: event.id,
    title: text("note"),
    content: text("content"),
  });
  const [supportTicket] = await insert<{ id: string }>("support_tickets", {
    venue_id: venueId,
    event_id: event.id,
    submitted_by: "couple",
    name: text("ticket-name"),
    problem: text("ticket-problem"),
    description: text("ticket-description"),
  });
  await insert("support_ticket_messages", { ticket_id: supportTicket.id, author: "admin", body: text("ticket-reply") });

  if (tag === "B") {
    await insert("event_invitations", {
      event_id: event.id,
      template_id: "classic",
      message: text("invitation"),
      photo_path: `${RUN}-b-photo.jpg`,
      public_slug: `${RUN}-b-slug`,
    });
    await insert("event_menu_templates", { event_id: event.id, menu_template_id: menuTemplateId });
    await insert("event_menu_submissions", {
      event_id: event.id,
      sent_by: "Младенците",
      counts: { [menuTemplateId]: 42 },
      menu_titles: { [menuTemplateId]: text("menu") },
      total: 42,
    });
  }

  // Guests' album. A's photos have real files (the zip streams them); B's
  // rows carry the secret and need none.
  const photoPaths = [0, 1].map((i) => `${event.id}/photos/${RUN}-${tag}-${i}.jpg`);
  if (tag === "A") {
    for (const p of photoPaths) {
      const { error } = await admin.storage
        .from("event-media")
        .upload(p, new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2])], { type: "image/jpeg" }));
      if (error) throw error;
      uploadedMediaPaths.push(p);
    }
  }
  const photos = await insert<{ id: string }>(
    "event_photos",
    photoPaths.map((p) => ({ event_id: event.id, storage_path: p, bytes: 6, mime: "image/jpeg", uploader_name: text("uploader"), consent_at: new Date().toISOString() })),
  );
  const [greeting] = await insert<{ id: string }>("event_greetings", {
    event_id: event.id, first_name: text("first"), last_name: "Guest", message: text("greeting"),
  });

  const [answer] = await insert<{ id: string }>("event_rsvp_answers", {
    event_id: event.id, source: "shared", full_name: text("answer"), phone: tag === "B" ? SECRET.slice(0, 50) : null,
    status: "confirmed", party_size: 2, comment: text("answer comment"), match: "review", review_state: "pending",
  });

  if (tag === "B") {
    await insert("event_changes", { event_id: event.id, section: "rooms", side: "venue", changed_by: "Салата", field: "added", new_value: { name: SECRET } });
    await insert("event_change_seen", { event_id: event.id, viewer: "couple", section: "menus", seen_up_to: new Date().toISOString() });
  }

  return {
    eventId: event.id,
    roomId: room.id,
    photoIds: [photos[0].id, photos[1].id],
    greetingId: greeting.id,
    answerId: answer.id,
    guestId: guest.id,
    budgetId: budget.id,
    budgetPaymentId: budgetPayment.id,
    checklistId: checklist.id,
    subtaskId: subtask.id,
    agendaIds: [agenda[0].id, agenda[1].id],
    locationId: location.id,
    noteId: note.id,
    supportTicketId: supportTicket.id,
    draftElementId,
    layoutElementId: layout.id,
  };
}

/** Everything event B owns, read with the service-role client in a stable order. */
async function snapshotEvent(f: EventFixture): Promise<Record<string, Row[]>> {
  const byEvent = async (table: string, key = "event_id", order = "id") => {
    const q = admin.from(table).select("*").eq(key, f.eventId);
    const { data, error } = await (order ? q.order(order) : q);
    if (error) throw new Error(`${table}: ${error.message}`);
    return data as Row[];
  };
  const { data: subtasks, error: subtaskError } = await admin
    .from("event_checklist_subtasks")
    .select("*, event_checklist_items!inner(event_id)")
    .eq("event_checklist_items.event_id", f.eventId)
    .order("id");
  if (subtaskError) throw subtaskError;
  return {
    events: await byEvent("events", "id"),
    event_rooms: await byEvent("event_rooms", "event_id", ""),
    event_layout_elements: await byEvent("event_layout_elements"),
    event_seat_assignments: await byEvent("event_seat_assignments"),
    event_guests: await byEvent("event_guests"),
    event_budget_items: await byEvent("event_budget_items"),
    event_budget_payments: await byEvent("event_budget_payments"),
    event_checklist_items: await byEvent("event_checklist_items"),
    event_checklist_subtasks: subtasks as Row[],
    event_agenda_items: await byEvent("event_agenda_items"),
    event_locations: await byEvent("event_locations"),
    event_notes: await byEvent("event_notes"),
    event_invitations: await byEvent("event_invitations", "event_id", ""),
    event_menu_templates: await byEvent("event_menu_templates", "event_id", ""),
    event_menu_submissions: await byEvent("event_menu_submissions"),
    event_photos: await byEvent("event_photos"),
    event_greetings: await byEvent("event_greetings"),
    event_changes: await byEvent("event_changes"),
    event_change_seen: await byEvent("event_change_seen", "event_id", "section"),
    event_rsvp_answers: await byEvent("event_rsvp_answers"),
  };
}

async function expectBUntouched() {
  expect(await snapshotEvent(B)).toEqual(bSnapshot);
}

/** B's identifiers that must never show up in a response to A. */
function bSecrets(): string[] {
  return [
    SECRET,
    B.eventId,
    B.guestId,
    B.budgetId,
    B.budgetPaymentId,
    B.checklistId,
    B.subtaskId,
    ...B.agendaIds,
    B.locationId,
    B.noteId,
    B.supportTicketId,
    B.draftElementId,
    B.layoutElementId,
    `${RUN}-b-slug`,
    `${RUN}-b-photo.jpg`,
    `${RUN}-b-secret@test.local`,
    ...B.photoIds,
    B.greetingId,
    B.answerId,
  ];
}

type CallOptions = { body?: unknown; query?: Record<string, string>; form?: FormData };

/** Invokes a route handler as event A, the way it runs behind proxy.ts. */
async function call<P>(
  handler: RouteHandler<P>,
  params: P,
  method: string,
  opts: CallOptions = {},
): Promise<{ status: number; text: string; json: unknown }> {
  const headers = new Headers({ [COUPLE_EVENT_HEADER]: A.eventId });
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(opts.body);
  }
  const qs = opts.query ? `?${new URLSearchParams(opts.query)}` : "";
  const res = await handler(new NextRequest(`http://localhost/api/couple/test${qs}`, { method, headers, body }), {
    params,
  });
  const text = await res.text();
  for (const secret of bSecrets()) expect(text, `response leaked ${secret}`).not.toContain(secret);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, text, json };
}

const NONE = {} as Record<string, never>;

async function adminRow(table: string, id: string): Promise<Row | null> {
  const { data, error } = await admin.from(table).select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data as Row | null;
}

async function resetASeating() {
  const draft = { [A.roomId]: [draftElement(A.draftElementId, A.eventId, A.roomId, `${RUN} draft table A`)] };
  const { error } = await admin
    .from("events")
    .update({
      seating_draft: draft,
      seating_draft_undo: draft,
      seating_confirmed_at: {},
      // One undo step (0072 history), so the undo route has something to do.
      seating_history: { [A.roomId]: { past: [{ elements: draft[A.roomId], seats: [] }], future: [] } },
    })
    .eq("id", A.eventId);
  if (error) throw error;
}

async function aEvent(): Promise<Row> {
  return (await adminRow("events", A.eventId))!;
}

// ---------------------------------------------------------------------------
// One entry per route file (relative to app/api/couple), one test per
// exported method. Each test attacks with B's ids, checks A's own control
// call worked, and ends by asserting B is untouched.

type MethodTests = Record<string, () => Promise<void>>;

/** Event B's full organizer (0217), created on first use. */
let bCoOrganizerId: string | null = null;
async function bCoOrganizer(): Promise<string> {
  if (!bCoOrganizerId) {
    const { data, error } = await admin.rpc("create_event_organizer", {
      p_event_id: B.eventId,
      p_full_name: `${RUN} B Co`,
      p_email: "bco@example.com",
      p_party: "",
      p_phone: "",
      p_username: `${RUN}-b-co`,
      p_password: "b-co-password-1",
    });
    if (error) throw error;
    bCoOrganizerId = data as string;
  }
  return bCoOrganizerId;
}

const ROUTES: Record<string, { module: Record<string, unknown>; methods: MethodTests }> = {
  "agenda/route.ts": {
    module: agendaRoute,
    methods: {
      GET: async () => {
        const res = await call(agendaRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        // Event A has a hall booked, so it also has the restaurant item added on its own (0158).
        const rows = res.json as Row[];
        expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining([...A.agendaIds]));
        expect(rows.every((r) => r.event_id === A.eventId)).toBe(true);
        for (const id of B.agendaIds) expect(rows.map((r) => r.id)).not.toContain(id);
      },
      POST: async () => {
        const res = await call(agendaRoute.POST, NONE, "POST", { body: { title: "A new agenda" } });
        expect(res.status).toBe(200);
        expect((res.json as Row).event_id).toBe(A.eventId);
      },
    },
  },
  "agenda/[id]/route.ts": {
    module: agendaIdRoute,
    methods: {
      PATCH: async () => {
        for (const id of B.agendaIds) {
          expect((await call(agendaIdRoute.PATCH, { id }, "PATCH", { body: { title: "hijacked" } })).status).toBe(400);
          for (const direction of ["up", "down"]) {
            const res = await call(agendaIdRoute.PATCH, { id }, "PATCH", { body: { type: "move", direction } });
            expect(res.status).toBe(400);
          }
        }
        const own = await call(agendaIdRoute.PATCH, { id: A.agendaIds[0] }, "PATCH", { body: { title: "A edited" } });
        expect(own.status).toBe(200);
        expect((await adminRow("event_agenda_items", A.agendaIds[0]))!.title).toBe("A edited");
      },
      DELETE: async () => {
        await call(agendaIdRoute.DELETE, { id: B.agendaIds[0] }, "DELETE");
        expect(await adminRow("event_agenda_items", B.agendaIds[0])).not.toBeNull();
        expect((await call(agendaIdRoute.DELETE, { id: A.agendaIds[1] }, "DELETE")).status).toBe(200);
        expect(await adminRow("event_agenda_items", A.agendaIds[1])).toBeNull();
      },
    },
  },
  "agenda/[id]/photo/route.ts": {
    module: agendaPhotoRoute,
    methods: {
      POST: async () => {
        // D2: no signed upload for B's item; A's own item gets one in A's staging folder only.
        for (const id of B.agendaIds) expect((await call(agendaPhotoRoute.POST, { id }, "POST")).status).toBe(400);
        const own = await call(agendaPhotoRoute.POST, { id: A.agendaIds[0] }, "POST");
        expect(own.status).toBe(200);
        expect((own.json as { path: string }).path.startsWith(`pending/${A.eventId}/`)).toBe(true);
      },
      GET: async () => {
        // B's item is refused (no redirect, no signed link) even when it really has a photo, so 400 is not a 404 in disguise.
        await admin.from("event_agenda_items").update({ photo_path: `${B.eventId}/agenda/${RUN}-real.png` }).eq("id", B.agendaIds[0]);
        for (const id of B.agendaIds) {
          const res = await call(agendaPhotoRoute.GET, { id }, "GET");
          expect(res.status).toBe(400);
        }
        await admin.from("event_agenda_items").update({ photo_path: null }).eq("id", B.agendaIds[0]);
        expect((await call(agendaPhotoRoute.GET, { id: A.agendaIds[0] }, "GET")).status).toBe(404);
      },
      DELETE: async () => {
        for (const id of B.agendaIds) expect((await call(agendaPhotoRoute.DELETE, { id }, "DELETE")).status).toBe(400);
        const own = await call(agendaPhotoRoute.DELETE, { id: A.agendaIds[0] }, "DELETE");
        expect(own.status).toBe(200);
      },
    },
  },
  "agenda/[id]/photo/confirm/route.ts": {
    module: agendaPhotoConfirmRoute,
    methods: {
      POST: async () => {
        // A cannot attach a file to B's item, nor one from B's staging folder to its own.
        const aPath = `pending/${A.eventId}/00000000-0000-4000-8000-000000000000`;
        const bPath = `pending/${B.eventId}/00000000-0000-4000-8000-000000000000`;
        for (const id of B.agendaIds) {
          expect((await call(agendaPhotoConfirmRoute.POST, { id }, "POST", { body: { path: aPath } })).status).toBe(400);
        }
        expect((await call(agendaPhotoConfirmRoute.POST, { id: A.agendaIds[0] }, "POST", { body: { path: bPath } })).status).toBe(400);
        for (const id of B.agendaIds) expect((await adminRow("event_agenda_items", id))!.photo_path).toBeNull();
      },
    },
  },
  "budget/route.ts": {
    module: budgetRoute,
    methods: {
      GET: async () => {
        const res = await call(budgetRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text).toContain(A.budgetId);
      },
      POST: async () => {
        const res = await call(budgetRoute.POST, NONE, "POST", { body: { category: "other", name: "A new" } });
        expect(res.status).toBe(200);
        expect((res.json as Row).event_id ?? A.eventId).toBe(A.eventId);
      },
    },
  },
  "budget/[id]/route.ts": {
    module: budgetIdRoute,
    methods: {
      PATCH: async () => {
        const body = { category: "other", name: "hijacked", estimated_amount: 1, paid_amount: 1 };
        expect((await call(budgetIdRoute.PATCH, { id: B.budgetId }, "PATCH", { body })).status).toBe(400);
        const own = await call(budgetIdRoute.PATCH, { id: A.budgetId }, "PATCH", { body: { ...body, name: "A edited" } });
        expect(own.status).toBe(200);
        expect((await adminRow("event_budget_items", A.budgetId))!.name).toBe("A edited");
      },
      DELETE: async () => {
        await call(budgetIdRoute.DELETE, { id: B.budgetId }, "DELETE");
        expect(await adminRow("event_budget_items", B.budgetId)).not.toBeNull();
      },
    },
  },
  "budget/[id]/payments/route.ts": {
    module: budgetPaymentsRoute,
    methods: {
      POST: async () => {
        expect((await call(budgetPaymentsRoute.POST, { id: B.budgetId }, "POST", { body: { amount: 5, paid_by: "planted" } })).status).toBe(400);
        const own = await call(budgetPaymentsRoute.POST, { id: A.budgetId }, "POST", { body: { amount: 5, paid_by: "A new" } });
        expect(own.status).toBe(200);
        expect((own.json as Row).id).toBe(A.budgetId);
      },
    },
  },
  "budget/[id]/payments/[paymentId]/route.ts": {
    module: budgetPaymentIdRoute,
    methods: {
      // B's payment named under B's item, and under A's own item: neither reaches it.
      PATCH: async () => {
        const body = { amount: 7, paid_by: "hijacked" };
        expect((await call(budgetPaymentIdRoute.PATCH, { id: B.budgetId, paymentId: B.budgetPaymentId }, "PATCH", { body })).status).toBe(400);
        expect((await call(budgetPaymentIdRoute.PATCH, { id: A.budgetId, paymentId: B.budgetPaymentId }, "PATCH", { body })).status).toBe(400);
        const own = await call(budgetPaymentIdRoute.PATCH, { id: A.budgetId, paymentId: A.budgetPaymentId }, "PATCH", { body: { ...body, paid_by: "A edited" } });
        expect(own.status).toBe(200);
        expect((await adminRow("event_budget_payments", A.budgetPaymentId))!.paid_by).toBe("A edited");
      },
      DELETE: async () => {
        await call(budgetPaymentIdRoute.DELETE, { id: B.budgetId, paymentId: B.budgetPaymentId }, "DELETE");
        await call(budgetPaymentIdRoute.DELETE, { id: A.budgetId, paymentId: B.budgetPaymentId }, "DELETE");
        expect(await adminRow("event_budget_payments", B.budgetPaymentId)).not.toBeNull();
        expect((await call(budgetPaymentIdRoute.DELETE, { id: A.budgetId, paymentId: A.budgetPaymentId }, "DELETE")).status).toBe(200);
        expect(await adminRow("event_budget_payments", A.budgetPaymentId)).toBeNull();
      },
    },
  },
  "checklist/route.ts": {
    module: checklistRoute,
    methods: {
      GET: async () => {
        const res = await call(checklistRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text).toContain(A.checklistId);
        expect(res.text).toContain(A.subtaskId);
      },
      POST: async () => {
        const res = await call(checklistRoute.POST, NONE, "POST", { body: { title: "A new task" } });
        expect(res.status).toBe(200);
        expect((res.json as Row).event_id ?? A.eventId).toBe(A.eventId);
      },
    },
  },
  "checklist/[id]/route.ts": {
    module: checklistIdRoute,
    methods: {
      PATCH: async () => {
        const id = B.checklistId;
        expect((await call(checklistIdRoute.PATCH, { id }, "PATCH", { body: { title: "hijacked" } })).status).toBe(400);
        const toggle = { type: "toggle", is_done: true };
        expect((await call(checklistIdRoute.PATCH, { id }, "PATCH", { body: toggle })).status).toBe(400);
        const own = await call(checklistIdRoute.PATCH, { id: A.checklistId }, "PATCH", { body: toggle });
        expect(own.status).toBe(200);
        expect((await adminRow("event_checklist_items", A.checklistId))!.is_done).toBe(true);
      },
      DELETE: async () => {
        await call(checklistIdRoute.DELETE, { id: B.checklistId }, "DELETE");
        expect(await adminRow("event_checklist_items", B.checklistId)).not.toBeNull();
      },
    },
  },
  "checklist/[id]/subtasks/route.ts": {
    module: subtasksRoute,
    methods: {
      POST: async () => {
        const res = await call(subtasksRoute.POST, { id: B.checklistId }, "POST", { body: { title: "planted" } });
        expect(res.status).toBe(400);
        const own = await call(subtasksRoute.POST, { id: A.checklistId }, "POST", { body: { title: "A sub" } });
        expect(own.status).toBe(200);
      },
    },
  },
  "checklist/[id]/subtasks/[subtaskId]/route.ts": {
    module: subtaskIdRoute,
    methods: {
      PATCH: async () => {
        const body = { is_done: true };
        // B's item + B's subtask, and A's own item + B's subtask.
        for (const id of [B.checklistId, A.checklistId]) {
          const res = await call(subtaskIdRoute.PATCH, { id, subtaskId: B.subtaskId }, "PATCH", { body });
          expect(res.status).toBe(400);
        }
        const own = await call(subtaskIdRoute.PATCH, { id: A.checklistId, subtaskId: A.subtaskId }, "PATCH", { body });
        expect(own.status).toBe(200);
        expect((await adminRow("event_checklist_subtasks", A.subtaskId))!.is_done).toBe(true);
      },
      DELETE: async () => {
        for (const id of [B.checklistId, A.checklistId]) {
          await call(subtaskIdRoute.DELETE, { id, subtaskId: B.subtaskId }, "DELETE");
        }
        expect(await adminRow("event_checklist_subtasks", B.subtaskId)).not.toBeNull();
      },
    },
  },
  "contact-info/route.ts": {
    module: contactInfoRoute,
    methods: {
      PATCH: async () => {
        const res = await call(contactInfoRoute.PATCH, NONE, "PATCH", {
          body: { contact_email: "a@test.local", contact_phone: "111", event_id: B.eventId, id: B.eventId },
        });
        expect(res.status).toBe(200);
        expect((await aEvent()).contact_email).toBe("a@test.local");
      },
    },
  },
  "guest-count/route.ts": {
    module: guestCountRoute,
    methods: {
      PATCH: async () => {
        const res = await call(guestCountRoute.PATCH, NONE, "PATCH", {
          body: { guest_count_estimate: 5, event_id: B.eventId },
        });
        expect(res.status).toBe(200);
        expect((await aEvent()).guest_count_estimate).toBe(5);
      },
    },
  },
  "theme/route.ts": {
    module: themeRoute,
    methods: {
      PATCH: async () => {
        const res = await call(themeRoute.PATCH, NONE, "PATCH", { body: { theme_id: "sage", event_id: B.eventId } });
        expect(res.status).toBe(200);
        expect((await aEvent()).theme_id).toBe("sage");
        // The body's event_id is ignored: the other couple's event is untouched.
        const { data: other } = await admin.from("events").select("theme_id").eq("id", B.eventId).single();
        expect(other!.theme_id).toBeNull();
      },
    },
  },
  "guests/route.ts": {
    module: guestsRoute,
    methods: {
      GET: async () => {
        const res = await call(guestsRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text).toContain(A.guestId);
      },
      POST: async () => {
        const res = await call(guestsRoute.POST, NONE, "POST", { body: { full_name: "A new guest" } });
        expect(res.status).toBe(200);
        expect((res.json as Row).event_id ?? A.eventId).toBe(A.eventId);
      },
    },
  },
  "guests/[id]/route.ts": {
    module: guestsIdRoute,
    methods: {
      PATCH: async () => {
        const id = B.guestId;
        for (const body of [
          { full_name: "hijacked" },
          { type: "status", rsvp_status: "declined" },
          { type: "side", side: "groom" },
        ]) {
          expect((await call(guestsIdRoute.PATCH, { id }, "PATCH", { body })).status).toBe(400);
        }
        const own = await call(guestsIdRoute.PATCH, { id: A.guestId }, "PATCH", {
          body: { type: "status", rsvp_status: "confirmed" },
        });
        expect(own.status).toBe(200);
        expect((await adminRow("event_guests", A.guestId))!.rsvp_status).toBe("confirmed");
      },
      DELETE: async () => {
        await call(guestsIdRoute.DELETE, { id: B.guestId }, "DELETE");
        expect(await adminRow("event_guests", B.guestId)).not.toBeNull();
      },
    },
  },
  "guests/[id]/greetings/route.ts": {
    module: guestsGreetingsRoute,
    methods: {
      GET: async () => {
        expect((await call(guestsGreetingsRoute.GET, { id: B.guestId }, "GET")).json).toEqual({ greetings: [] });
        expect((await call(guestsGreetingsRoute.GET, { id: A.guestId }, "GET")).status).toBe(200);
      },
    },
  },
  "guests/[id]/answers/route.ts": {
    module: guestsAnswersRoute,
    methods: {
      GET: async () => {
        expect((await call(guestsAnswersRoute.GET, { id: B.guestId }, "GET")).json).toEqual({ history: [] });
        expect((await call(guestsAnswersRoute.GET, { id: A.guestId }, "GET")).status).toBe(200);
      },
      POST: async () => {
        expect((await call(guestsAnswersRoute.POST, { id: B.guestId }, "POST", { body: { status: "declined" } })).status).toBe(400);
        const own = await call(guestsAnswersRoute.POST, { id: A.guestId }, "POST", { body: { status: "later" } });
        expect(own.status).toBe(200);
        expect((await adminRow("event_guests", A.guestId))!.rsvp_status).toBe("later");
      },
    },
  },
  "rsvp-answers/route.ts": {
    module: rsvpAnswersRoute,
    methods: {
      GET: async () => {
        const res = await call(rsvpAnswersRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text).toContain(A.answerId);
      },
    },
  },
  "rsvp-answers/[id]/route.ts": {
    module: rsvpAnswerIdRoute,
    methods: {
      POST: async () => {
        expect((await call(rsvpAnswerIdRoute.POST, { id: B.answerId }, "POST", { body: { action: "ignore" } })).status).toBe(400);
        // A's own answer onto B's guest: refused, nothing applied.
        expect((await call(rsvpAnswerIdRoute.POST, { id: A.answerId }, "POST", { body: { action: "guest", guest_id: B.guestId } })).status).toBe(400);
        expect((await adminRow("event_rsvp_answers", A.answerId))!.review_state).toBe("pending");
        expect((await call(rsvpAnswerIdRoute.POST, { id: A.answerId }, "POST", { body: { action: "ignore" } })).status).toBe(200);
      },
    },
  },
  "guests/[id]/seat/route.ts": {
    module: guestsSeatRoute,
    methods: {
      GET: async () => {
        expect((await call(guestsSeatRoute.GET, { id: B.guestId }, "GET")).json).toEqual({ seat: null });
        expect((await call(guestsSeatRoute.GET, { id: A.guestId }, "GET")).status).toBe(200);
      },
    },
  },
  "guests/export/route.ts": {
    module: guestsExportRoute,
    methods: {
      GET: async () => {
        const res = await call(guestsExportRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        const { data: own } = await admin.from("event_guests").select("full_name").eq("id", A.guestId).single();
        expect(res.text).toContain(own!.full_name);
      },
    },
  },
  "guests/export/xlsx/route.ts": {
    module: guestsExportXlsxRoute,
    methods: {
      GET: async () => {
        const res = await call(guestsExportXlsxRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        // The file is a zip: it starts with "PK" and never carries another event's guests.
        expect(res.text.startsWith("PK")).toBe(true);
      },
    },
  },
  "guests/group/route.ts": {
    module: guestsGroupRoute,
    methods: {
      PATCH: async () => {
        // Both events' seeded guests share the group name: A's answer reaches only A's guests.
        const group = `${RUN} family`;
        const res = await call(guestsGroupRoute.PATCH, NONE, "PATCH", { body: { group, attendance: "restaurant_only", event_id: B.eventId } });
        expect(res.json).toEqual({ count: 1 });
        expect((await adminRow("event_guests", A.guestId))!.attendance).toBe("restaurant_only");
        expect((await adminRow("event_guests", B.guestId))!.attendance).toBe("all_day");
      },
    },
  },
  "guests/import/route.ts": {
    module: guestsImportRoute,
    methods: {
      POST: async () => {
        const csv = `Име и презиме\n${RUN} imported guest\n`;
        const res = await call(guestsImportRoute.POST, NONE, "POST", { body: { csv, event_id: B.eventId } });
        expect(res.json).toMatchObject({ imported: 1, skipped: 0, skippedNames: [] });
        const { data } = await admin.from("event_guests").select("event_id").eq("full_name", `${RUN} imported guest`);
        expect(data).toEqual([{ event_id: A.eventId }]);
      },
    },
  },
  "account/password/route.ts": {
    module: accountPasswordRoute,
    methods: {
      // Group D 4b: the password that changes is the one of the session's own
      // login. Event B's session cookie under event A's id changes nothing.
      POST: async () => {
        const id = await bCoOrganizer();
        const cookie = `${RUN}-b-co-session`;
        await admin.from("couple_sessions").upsert({
          token: await hashSessionToken(cookie),
          event_id: B.eventId,
          organizer_id: id,
          expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        });
        const before = await adminRow("event_co_organizers", id);
        const res = await accountPasswordRoute.POST(
          new NextRequest("http://localhost/api/couple/account/password", {
            method: "POST",
            headers: { [COUPLE_EVENT_HEADER]: A.eventId, "content-type": "application/json", cookie: `couple_session=${cookie}` },
            body: JSON.stringify({ current_password: "b-co-password-1", new_password: "hijacked-password" }),
          }),
          { params: NONE },
        );
        expect(res.status).toBe(401);
        expect((await adminRow("event_co_organizers", id))!.password_hash).toBe(before!.password_hash);
        const { data: sessions } = await admin.from("couple_sessions").select("token").eq("event_id", B.eventId);
        expect(sessions).toHaveLength(1);
      },
    },
  },
  "organizers/route.ts": {
    module: organizersRoute,
    methods: {
      GET: async () => {
        await admin.rpc("create_event_organizer", { p_event_id: B.eventId, p_full_name: `${RUN} B Org`, p_email: `${RUN}-b@example.com`, p_party: "", p_phone: "070 123 456", p_username: `${RUN}-b-org`, p_password: "b-org-password-1" });
        const res = await call(organizersRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text).not.toContain(`${RUN}-b-org`);
        expect(res.text).not.toContain(`${RUN} B Org`);
      },
      POST: async () => {
        const res = await call(organizersRoute.POST, NONE, "POST", {
          body: { full_name: `${RUN} A Org`, email: "a-org@example.com", username: `${RUN}-a-org`, password: "a-org-password-1", event_id: B.eventId },
        });
        expect(res.status).toBe(200);
        const { data } = await admin.from("event_co_organizers").select("event_id, access").eq("username", `${RUN}-a-org`).single();
        expect(data).toEqual({ event_id: A.eventId, access: "full" });
      },
    },
  },
  "organizers/me/route.ts": {
    module: organizersMeRoute,
    methods: {
      // The row edited comes from the session's organizer id, never the request: the shared login has none.
      PATCH: async () => {
        const res = await call(organizersMeRoute.PATCH, NONE, "PATCH", { body: { full_name: "Хакер", email: "h@example.com", phone: "" } });
        expect(res.status).toBe(403);
        const { data } = await admin.from("event_co_organizers").select("full_name").eq("event_id", B.eventId).eq("access", "full");
        for (const r of data ?? []) expect(r.full_name).not.toBe("Хакер");
      },
    },
  },
  "reminder/route.ts": {
    module: reminderRoute,
    methods: {
      GET: async () => {
        const res = await call(reminderRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
      },
      PATCH: async () => {
        const res = await call(reminderRoute.PATCH, NONE, "PATCH", {
          body: { send_at: new Date(Date.now() + 86_400_000).toISOString(), enabled: false, event_id: B.eventId },
        });
        expect(res.status).toBe(200);
        expect((await admin.from("event_reminders").select("status").eq("event_id", A.eventId).single()).data!.status).toBe("cancelled");
        expect((await admin.from("event_reminders").select("event_id").eq("event_id", B.eventId)).data).toEqual([]);
      },
    },
  },
  "reminder/confirm/route.ts": {
    module: reminderConfirmRoute,
    methods: {
      POST: async () => {
        // Outside the heads-up window (or switched off) nothing changes; the other event is never touched.
        const res = await call(reminderConfirmRoute.POST, NONE, "POST");
        expect(res.status).toBe(200);
        expect((await admin.from("event_reminders").select("event_id").eq("event_id", B.eventId)).data).toEqual([]);
      },
    },
  },
  "reminder/send-now/route.ts": {
    module: reminderSendNowRoute,
    methods: {
      POST: async () => {
        // Nothing is on hold for event A: refused (400), and the other event is never touched.
        const res = await call(reminderSendNowRoute.POST, NONE, "POST");
        expect(res.status).toBe(400);
        expect((await admin.from("event_reminders").select("event_id").eq("event_id", B.eventId)).data).toEqual([]);
      },
    },
  },
  "guests/sent/route.ts": {
    module: guestsSentRoute,
    methods: {
      POST: async () => {
        const res = await call(guestsSentRoute.POST, NONE, "POST", { body: { guest_ids: [B.guestId, A.guestId], channel: "sms" } });
        expect(res.status).toBe(200);
        expect((res.json as { guests: Row[] }).guests.map((g) => g.id)).toEqual([A.guestId]);
        expect((await adminRow("event_guests", A.guestId))!.invitation_channel).toBe("sms");
      },
    },
  },
  "guests/email/route.ts": {
    module: guestsEmailRoute,
    methods: {
      POST: async () => {
        // Email is not configured in tests: refused before anything is read or sent.
        const res = await call(guestsEmailRoute.POST, NONE, "POST", { body: { guest_ids: [B.guestId] } });
        expect(res.json).toEqual({ error: "Праќањето email не е вклучено." });
      },
    },
  },
  "invitation/route.ts": {
    module: invitationRoute,
    methods: {
      GET: async () => {
        const res = await call(invitationRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
      },
      PUT: async () => {
        const res = await call(invitationRoute.PUT, NONE, "PUT", {
          body: { template_id: "modern", message: "A message", event_id: B.eventId },
        });
        expect(res.status).toBe(200);
        expect((res.json as Row).event_id).toBe(A.eventId);
        const again = await call(invitationRoute.GET, NONE, "GET");
        expect((again.json as Row).message).toBe("A message");
      },
    },
  },
  "invitation/photo/route.ts": {
    module: invitationPhotoRoute,
    methods: {
      POST: async () => {
        // SEC-005: returns a signed upload for A's own staging folder only.
        const res = await call(invitationPhotoRoute.POST, NONE, "POST");
        expect(res.status).toBe(200);
        const { path } = res.json as { path: string; token: string };
        expect(path.startsWith(`uploads/${A.eventId}/`)).toBe(true);
      },
      DELETE: async () => {
        const photoOf = async (id: string) => (await admin.from("event_invitations").select("photo_path").eq("event_id", id).single()).data!.photo_path;
        const before = await photoOf(A.eventId);
        expect((await call(invitationPhotoRoute.DELETE, NONE, "DELETE")).status).toBe(200);
        expect(await photoOf(A.eventId)).toBeNull();
        expect(await photoOf(B.eventId)).toBe(`${RUN}-b-photo.jpg`);
        await admin.from("event_invitations").update({ photo_path: before }).eq("event_id", A.eventId);
      },
    },
  },
  "invitation/photo/confirm/route.ts": {
    module: invitationPhotoConfirmRoute,
    methods: {
      POST: async () => {
        // A cannot attach a file from B's staging folder (or any other path).
        const bPath = `uploads/${B.eventId}/00000000-0000-4000-8000-000000000000`;
        const res = await call(invitationPhotoConfirmRoute.POST, NONE, "POST", { body: { path: bPath } });
        expect(res.status).toBe(400);
        const { data } = await admin.from("event_invitations").select("photo_path").eq("event_id", B.eventId).single();
        expect(data!.photo_path).toBe(`${RUN}-b-photo.jpg`);
      },
    },
  },
  "locations/route.ts": {
    module: locationsRoute,
    methods: {
      GET: async () => {
        const res = await call(locationsRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text).toContain(A.locationId);
      },
      POST: async () => {
        const res = await call(locationsRoute.POST, NONE, "POST", { body: { label: "A new place" } });
        expect(res.status).toBe(200);
      },
    },
  },
  "locations/[id]/route.ts": {
    module: locationsIdRoute,
    methods: {
      PATCH: async () => {
        const res = await call(locationsIdRoute.PATCH, { id: B.locationId }, "PATCH", { body: { label: "hijacked" } });
        expect(res.status).toBe(400);
        const own = await call(locationsIdRoute.PATCH, { id: A.locationId }, "PATCH", { body: { label: "A edited" } });
        expect(own.status).toBe(200);
        expect((await adminRow("event_locations", A.locationId))!.label).toBe("A edited");
      },
      DELETE: async () => {
        await call(locationsIdRoute.DELETE, { id: B.locationId }, "DELETE");
        expect(await adminRow("event_locations", B.locationId)).not.toBeNull();
      },
    },
  },
  "changes/route.ts": {
    module: changesRoute,
    methods: {
      GET: async () => {
        // B's venue-side change carries the secret; A must see none of it.
        const res = await call(changesRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.json).toEqual({ unseen: {}, venueNumbersUnseen: null });
      },
    },
  },
  "changes/seen/route.ts": {
    module: changesSeenRoute,
    methods: {
      POST: async () => {
        const res = await call(changesSeenRoute.POST, NONE, "POST", { body: { section: "rooms", up_to: new Date().toISOString() } });
        expect(res.status).toBe(200);
        expect(res.json).toEqual({ ok: true });
        expect((await admin.from("event_change_seen").select("event_id").eq("event_id", A.eventId).eq("viewer", "couple")).data).toHaveLength(1);
      },
    },
  },
  "menu-numbers/route.ts": {
    module: menuNumbersRoute,
    methods: {
      GET: async () => {
        const res = await call(menuNumbersRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text).not.toContain(SECRET);
      },
      POST: async () => {
        // A has no menus, so nothing is sent; B's submissions stay as they were.
        const res = await call(menuNumbersRoute.POST, NONE, "POST", { body: {} });
        expect(res.status).toBe(400);
        expect((await admin.from("event_menu_submissions").select("id").eq("event_id", A.eventId)).data).toEqual([]);
      },
    },
  },
  "notes/route.ts": {
    module: notesRoute,
    methods: {
      GET: async () => {
        const res = await call(notesRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text).toContain(A.noteId);
      },
      POST: async () => {
        const res = await call(notesRoute.POST, NONE, "POST", { body: { content: "A new note" } });
        expect(res.status).toBe(200);
      },
    },
  },
  "notes/[id]/route.ts": {
    module: notesIdRoute,
    methods: {
      PATCH: async () => {
        const res = await call(notesIdRoute.PATCH, { id: B.noteId }, "PATCH", { body: { content: "hijacked" } });
        expect(res.status).toBe(400);
        const own = await call(notesIdRoute.PATCH, { id: A.noteId }, "PATCH", { body: { content: "A edited" } });
        expect(own.status).toBe(200);
        expect((await adminRow("event_notes", A.noteId))!.content).toBe("A edited");
      },
      DELETE: async () => {
        await call(notesIdRoute.DELETE, { id: B.noteId }, "DELETE");
        expect(await adminRow("event_notes", B.noteId)).not.toBeNull();
      },
    },
  },
  "support/route.ts": {
    module: supportRoute,
    methods: {
      GET: async () => {
        // Scoped by event_id (lib/couple/support.ts), same shape as
        // notes/route.ts: no [id] route, so the generic bSecrets() check
        // inside call() is what proves B's tickets never reach A.
        const res = await call(supportRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
      },
      POST: async () => {
        const res = await call(supportRoute.POST, NONE, "POST", { body: { name: "A", problem: "A problem", description: "A description" } });
        expect(res.status).toBe(200);
        // The fixture venue has no manager login, so nobody there could read it: it goes to the admin (group E review).
        expect((res.json as { ticket: { eventId: string; routedTo: string } }).ticket).toMatchObject({ eventId: A.eventId, routedTo: "admin" });
      },
    },
  },
  "support/[id]/route.ts": {
    module: supportIdRoute,
    methods: {
      GET: async () => {
        const res = await call(supportIdRoute.GET, { id: B.supportTicketId }, "GET");
        expect(res.status).toBe(404);
        const own = await call(supportIdRoute.GET, { id: A.supportTicketId }, "GET");
        expect(own.status).toBe(200);
        expect((own.json as { messages: unknown[] }).messages).toHaveLength(1);
      },
      POST: async () => {
        const before = (await admin.from("support_ticket_messages").select("id").eq("ticket_id", B.supportTicketId)).data!.length;
        const res = await call(supportIdRoute.POST, { id: B.supportTicketId }, "POST", { body: { body: "hijacked" } });
        expect(res.status).toBe(404);
        expect((await admin.from("support_ticket_messages").select("id").eq("ticket_id", B.supportTicketId)).data!.length).toBe(before);
        const own = await call(supportIdRoute.POST, { id: A.supportTicketId }, "POST", { body: { body: "A follow-up" } });
        expect(own.status).toBe(200);
      },
    },
  },
  "seating/confirm/route.ts": {
    module: seatingConfirmRoute,
    methods: {
      GET: async () => {
        await resetASeating();
        const res = await call(seatingConfirmRoute.GET, NONE, "GET", { query: { room_id: B.roomId } });
        expect(res.status).toBe(400);
        const own = await call(seatingConfirmRoute.GET, NONE, "GET", { query: { room_id: A.roomId } });
        expect(own.status).toBe(200);
      },
      POST: async () => {
        await resetASeating();
        const res = await call(seatingConfirmRoute.POST, NONE, "POST", { body: { room_id: B.roomId } });
        expect(res.status).toBe(400);
        const own = await call(seatingConfirmRoute.POST, NONE, "POST", { body: { room_id: A.roomId } });
        expect(own.status).toBe(200);
        expect((await aEvent()).seating_confirmed_at).toHaveProperty(A.roomId);
      },
      DELETE: async () => {
        const res = await call(seatingConfirmRoute.DELETE, NONE, "DELETE", { query: { room_id: B.roomId } });
        expect(res.status).toBe(400);
      },
    },
  },
  "seating/elements/route.ts": {
    module: seatingElementsRoute,
    methods: {
      GET: async () => {
        await resetASeating();
        const res = await call(seatingElementsRoute.GET, NONE, "GET", { query: { room_id: B.roomId } });
        expect(res.status).toBe(400);
        const own = await call(seatingElementsRoute.GET, NONE, "GET", { query: { room_id: A.roomId } });
        expect(own.status).toBe(200);
        expect(own.text).toContain(A.draftElementId);
      },
      POST: async () => {
        await resetASeating();
        const element = { element_type: "table", x_cm: 1, y_cm: 1, width_cm: 100, length_cm: 100 };
        const res = await call(seatingElementsRoute.POST, NONE, "POST", {
          // event_id in the body is overwritten by the route; room B is refused.
          body: { ...element, room_id: B.roomId, event_id: B.eventId },
        });
        expect(res.status).toBe(400);
        const own = await call(seatingElementsRoute.POST, NONE, "POST", {
          body: { ...element, room_id: A.roomId, event_id: B.eventId },
        });
        expect(own.status).toBe(200);
        expect((own.json as Row).event_id).toBe(A.eventId);
      },
    },
  },
  "seating/elements/[id]/route.ts": {
    module: seatingElementIdRoute,
    methods: {
      PATCH: async () => {
        await resetASeating();
        for (const id of [B.draftElementId, B.layoutElementId]) {
          for (const body of [
            { type: "position", x_cm: 5, y_cm: 5 },
            { type: "size", width_cm: 5, length_cm: 5 },
            { type: "rotation", rotation_deg: 45 },
            { type: "label", label: "hijacked" },
          ]) {
            expect((await call(seatingElementIdRoute.PATCH, { id }, "PATCH", { body })).status).toBe(400);
          }
        }
        const own = await call(seatingElementIdRoute.PATCH, { id: A.draftElementId }, "PATCH", {
          body: { type: "rotation", rotation_deg: 90 },
        });
        expect(own.status).toBe(200);
        expect((own.json as Row).rotation_deg).toBe(90);
      },
      DELETE: async () => {
        await resetASeating();
        for (const id of [B.draftElementId, B.layoutElementId]) {
          await call(seatingElementIdRoute.DELETE, { id }, "DELETE");
        }
        expect((await call(seatingElementIdRoute.DELETE, { id: A.draftElementId }, "DELETE")).status).toBe(200);
      },
    },
  },
  "seating/revert/route.ts": {
    module: seatingRevertRoute,
    methods: {
      POST: async () => {
        await resetASeating();
        const res = await call(seatingRevertRoute.POST, NONE, "POST", { body: { room_id: B.roomId } });
        expect(res.status).toBe(400);
        const own = await call(seatingRevertRoute.POST, NONE, "POST", { body: { room_id: A.roomId } });
        expect(own.status).toBe(200);
      },
    },
  },
  "seating/reset-baseline/route.ts": {
    module: seatingResetBaselineRoute,
    methods: {
      POST: async () => {
        await resetASeating();
        const res = await call(seatingResetBaselineRoute.POST, NONE, "POST", { body: { room_id: B.roomId } });
        expect(res.status).toBe(400);
        const own = await call(seatingResetBaselineRoute.POST, NONE, "POST", { body: { room_id: A.roomId } });
        expect(own.status).toBe(200);
      },
    },
  },
  "seating/proposals/route.ts": {
    module: seatingProposalsRoute,
    methods: {
      GET: async () => {
        await resetASeating();
        const res = await call(seatingProposalsRoute.GET, NONE, "GET", { query: { room_id: B.roomId } });
        expect(res.status).toBe(400);
        const own = await call(seatingProposalsRoute.GET, NONE, "GET", { query: { room_id: A.roomId } });
        expect(own.status).toBe(200);

        // Fix #3's proposal_id branch (getProposalDiff): same cross-event refusal.
        const { data: bProposal, error: bErr } = await admin
          .from("event_seating_proposals")
          .insert({ event_id: B.eventId, room_id: B.roomId, proposed_by: "venue", snapshot: { elements: [] } })
          .select("id").single();
        if (bErr) throw bErr;
        const foreign = await call(seatingProposalsRoute.GET, NONE, "GET", { query: { proposal_id: bProposal!.id } });
        expect(foreign.status).toBe(400);
        await admin.from("event_seating_proposals").delete().eq("id", bProposal!.id);

        const { data: aProposal, error: aErr } = await admin
          .from("event_seating_proposals")
          .insert({ event_id: A.eventId, room_id: A.roomId, proposed_by: "venue", snapshot: { elements: [] } })
          .select("id").single();
        if (aErr) throw aErr;
        const ownDiff = await call(seatingProposalsRoute.GET, NONE, "GET", { query: { proposal_id: aProposal!.id } });
        expect(ownDiff.status).toBe(200);
        expect((ownDiff.json as { before: unknown[]; after: unknown[] }).after).toEqual([]);
        await admin.from("event_seating_proposals").delete().eq("id", aProposal!.id);
      },
      POST: async () => {
        const { data: bProposal, error: bError } = await admin
          .from("event_seating_proposals")
          .insert({ event_id: B.eventId, room_id: B.roomId, proposed_by: "venue", snapshot: { elements: [] } })
          .select("id")
          .single();
        if (bError) throw bError;
        const res = await call(seatingProposalsRoute.POST, NONE, "POST", { body: { proposal_id: bProposal!.id, action: "approve" } });
        expect(res.status).toBe(400);

        const { data: aProposal, error: aError } = await admin
          .from("event_seating_proposals")
          .insert({ event_id: A.eventId, room_id: A.roomId, proposed_by: "venue", snapshot: { elements: [] } })
          .select("id")
          .single();
        if (aError) throw aError;
        const own = await call(seatingProposalsRoute.POST, NONE, "POST", { body: { proposal_id: aProposal!.id, action: "approve" } });
        expect(own.status).toBe(200);
      },
    },
  },
  "seating/seats/route.ts": {
    module: seatingSeatsRoute,
    methods: {
      GET: async () => {
        await resetASeating();
        const res = await call(seatingSeatsRoute.GET, NONE, "GET", { query: { room_id: B.roomId } });
        expect(res.status).toBe(400);
        const own = await call(seatingSeatsRoute.GET, NONE, "GET", { query: { room_id: A.roomId } });
        expect(own.status).toBe(200);
        expect(own.text).toContain(A.guestId);
      },
      PUT: async () => {
        await resetASeating();
        for (const element of [B.draftElementId, B.layoutElementId]) {
          const res = await call(seatingSeatsRoute.PUT, NONE, "PUT", {
            body: { room_id: B.roomId, layout_element_id: element, seats: [{ seat_number: 1, guest_id: B.guestId }] },
          });
          expect(res.status).toBe(400);
        }
        // Own room, B's table and guest: refused by the seat trigger.
        const mixed = await call(seatingSeatsRoute.PUT, NONE, "PUT", {
          body: { room_id: A.roomId, layout_element_id: B.layoutElementId, seats: [{ seat_number: 1, guest_id: B.guestId }] },
        });
        expect(mixed.status).toBe(409);
      },
    },
  },
  "seating/seats/move/route.ts": {
    module: seatingSeatsMoveRoute,
    methods: {
      POST: async () => {
        await resetASeating();
        const wrongRoom = await call(seatingSeatsMoveRoute.POST, NONE, "POST", {
          body: { room_id: B.roomId, guest_id: A.guestId, to_element_id: A.draftElementId, to_seat_number: 2 },
        });
        expect(wrongRoom.status).toBe(400);
        // Own room, but another event's guest: refused by the seat trigger.
        const mixed = await call(seatingSeatsMoveRoute.POST, NONE, "POST", {
          body: { room_id: A.roomId, guest_id: B.guestId, to_element_id: A.draftElementId, to_seat_number: 2 },
        });
        expect(mixed.status).toBe(409);
      },
    },
  },
  "seating/redo/route.ts": {
    module: seatingRedoRoute,
    methods: {
      POST: async () => {
        await resetASeating();
        expect((await call(seatingRedoRoute.POST, NONE, "POST", { body: { room_id: B.roomId } })).status).toBe(400);
        // Nothing to redo yet: a user-facing refusal, not a crash.
        const own = await call(seatingRedoRoute.POST, NONE, "POST", { body: { room_id: A.roomId } });
        expect(own.status).toBe(400);
        expect((own.json as Row).error).toBe("Нема што да се повтори.");
      },
    },
  },
  "seating/history/route.ts": {
    module: seatingHistoryRoute,
    methods: {
      GET: async () => {
        await resetASeating();
        expect((await call(seatingHistoryRoute.GET, NONE, "GET", { query: { room_id: B.roomId } })).status).toBe(400);
        const own = await call(seatingHistoryRoute.GET, NONE, "GET", { query: { room_id: A.roomId } });
        expect(own.status).toBe(200);
        expect(own.json).toEqual({ canUndo: expect.any(Boolean), canRedo: expect.any(Boolean) });
      },
    },
  },
  "seating/group/route.ts": {
    module: seatingGroupRoute,
    methods: {
      POST: async () => {
        await resetASeating();
        const res = await call(seatingGroupRoute.POST, NONE, "POST", {
          body: { room_id: B.roomId, element_ids: [B.draftElementId, B.layoutElementId] },
        });
        expect(res.status).toBe(400);
        // Own room, B's element ids: nothing to group.
        const mixed = await call(seatingGroupRoute.POST, NONE, "POST", {
          body: { room_id: A.roomId, element_ids: [B.draftElementId, B.layoutElementId] },
        });
        expect(mixed.status).toBe(400);
      },
      DELETE: async () => {
        await resetASeating();
        const groupId = crypto.randomUUID();
        expect((await call(seatingGroupRoute.DELETE, NONE, "DELETE", { query: { room_id: B.roomId, group_id: groupId } })).status).toBe(400);
        expect((await call(seatingGroupRoute.DELETE, NONE, "DELETE", { query: { room_id: A.roomId, group_id: groupId } })).status).toBe(200);
      },
    },
  },
  "seating/undo/route.ts": {
    module: seatingUndoRoute,
    methods: {
      POST: async () => {
        await resetASeating();
        const res = await call(seatingUndoRoute.POST, NONE, "POST", { body: { room_id: B.roomId } });
        expect(res.status).toBe(400);
        const own = await call(seatingUndoRoute.POST, NONE, "POST", { body: { room_id: A.roomId } });
        expect(own.status).toBe(200);
      },
    },
  },  "album/photos/route.ts": {
    module: albumPhotosRoute,
    methods: {
      GET: async () => {
        const res = await call(albumPhotosRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(((res.json as { photos: Row[] }).photos).map((p) => p.id).sort()).toEqual([...A.photoIds].sort());
      },
    },
  },
  "album/photos/[id]/route.ts": {
    module: albumPhotoIdRoute,
    methods: {
      PATCH: async () => {
        for (const id of B.photoIds) await call(albumPhotoIdRoute.PATCH, { id }, "PATCH", { body: { hidden: true } });
        expect((await call(albumPhotoIdRoute.PATCH, { id: A.photoIds[0] }, "PATCH", { body: { hidden: true } })).status).toBe(200);
        expect((await adminRow("event_photos", A.photoIds[0]))!.hidden_at).not.toBeNull();
        await call(albumPhotoIdRoute.PATCH, { id: A.photoIds[0] }, "PATCH", { body: { hidden: false } });
      },
      DELETE: async () => {
        await call(albumPhotoIdRoute.DELETE, { id: B.photoIds[0] }, "DELETE");
        expect((await call(albumPhotoIdRoute.DELETE, { id: A.photoIds[1] }, "DELETE")).status).toBe(200);
        expect(await adminRow("event_photos", A.photoIds[1])).toBeNull();
      },
    },
  },
  "album/photos/[id]/download/route.ts": {
    module: albumPhotoDownloadRoute,
    methods: {
      GET: async () => {
        expect((await call(albumPhotoDownloadRoute.GET, { id: B.photoIds[0] }, "GET")).status).toBe(404);
        const own = await call(albumPhotoDownloadRoute.GET, { id: A.photoIds[0] }, "GET");
        expect(own.status).toBe(200);
      },
    },
  },
  "album/zip/route.ts": {
    module: albumZipRoute,
    methods: {
      GET: async () => {
        const res = await call(albumZipRoute.GET, NONE, "GET", { query: { part: "1" } });
        expect(res.status).toBe(200);
        expect(res.text.startsWith("PK")).toBe(true);
      },
    },
  },
  // Group A task 7: the keepsake downloads. The PDF's text is compressed, so
  // the book is checked through its data (tests/supabase/keepsake_download);
  // the CSVs and ZIP names are stored as-is, so `call` sees any leak of B.
  "download/book/route.ts": {
    module: downloadBookRoute,
    methods: {
      GET: async () => {
        const res = await call(downloadBookRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text.startsWith("%PDF-")).toBe(true);
      },
    },
  },
  "download/tables/route.ts": {
    module: downloadTablesRoute,
    methods: {
      GET: async () => {
        const res = await call(downloadTablesRoute.GET, NONE, "GET");
        expect(res.status).toBe(200);
        expect(res.text.startsWith("PK")).toBe(true);
      },
    },
  },
  "download/media/route.ts": {
    module: downloadMediaRoute,
    methods: {
      GET: async () => {
        const res = await call(downloadMediaRoute.GET, NONE, "GET", { query: { part: "1" } });
        expect(res.status).toBe(200);
        expect(res.text.startsWith("PK")).toBe(true);
      },
    },
  },
  // The fixture's greetings have no video: nothing to download, for B's or A's.
  "greetings/[id]/download/route.ts": {
    module: greetingDownloadRoute,
    methods: {
      GET: async () => {
        expect((await call(greetingDownloadRoute.GET, { id: B.greetingId }, "GET")).status).toBe(404);
        expect((await call(greetingDownloadRoute.GET, { id: A.greetingId }, "GET")).status).toBe(404);
      },
    },
  },
  "greetings/zip/route.ts": {
    module: greetingsZipRoute,
    methods: {
      GET: async () => {
        expect((await call(greetingsZipRoute.GET, NONE, "GET", { query: { part: "1" } })).status).toBe(400);
      },
    },
  },
  "greetings/[id]/route.ts": {
    module: greetingIdRoute,
    methods: {
      PATCH: async () => {
        await call(greetingIdRoute.PATCH, { id: B.greetingId }, "PATCH", { body: { hidden: true } });
        expect((await call(greetingIdRoute.PATCH, { id: A.greetingId }, "PATCH", { body: { hidden: true } })).status).toBe(200);
        expect((await adminRow("event_greetings", A.greetingId))!.hidden_at).not.toBeNull();
      },
      DELETE: async () => {
        await call(greetingIdRoute.DELETE, { id: B.greetingId }, "DELETE");
        expect((await call(greetingIdRoute.DELETE, { id: A.greetingId }, "DELETE")).status).toBe(200);
        expect(await adminRow("event_greetings", A.greetingId)).toBeNull();
      },
    },
  },
};

/** Session routes: they establish the event id rather than trust it. */
const EXCLUDED = new Set(["login/route.ts", "logout/route.ts"]);
const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

function listRouteFiles(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listRouteFiles(full, base);
    return entry.name === "route.ts" ? [path.relative(base, full).split(path.sep).join("/")] : [];
  });
}

beforeAll(async () => {
  const [venue] = await insert<{ id: string }>("venues", { name: `${RUN} venue` });
  venueId = venue.id;
  const [template] = await insert<{ id: string }>("menu_templates", { venue_id: venueId, name: `${RUN} menu` });
  menuTemplateId = template.id;
  const items = await insert<{ id: string }>("menu_items", [
    { venue_id: venueId, course: "main", name: `${RUN} main`, tiers: ["special"] },
    { venue_id: venueId, course: "dessert", name: `${RUN} dessert`, tiers: ["special"] },
  ]);
  menuItemIds = [items[0].id, items[1].id];
  await insert(
    "menu_template_items",
    menuItemIds.map((id) => ({ menu_template_id: menuTemplateId, menu_item_id: id })),
  );

  A = await createEventFixture("A");
  B = await createEventFixture("B");
  bSnapshot = await snapshotEvent(B);
}, 60_000);

afterAll(async () => {
  if (uploadedPhotoPaths.length) await admin.storage.from("invitation-photos").remove(uploadedPhotoPaths);
  if (uploadedMediaPaths.length) await admin.storage.from("event-media").remove(uploadedMediaPaths);
  if (venueId) await admin.from("venues").delete().eq("id", venueId);
});

describe("couple API cross-event authorization (TEST-002)", () => {
  it("covers every couple route file and every exported method", () => {
    const files = listRouteFiles(path.join(process.cwd(), "app/api/couple")).filter((f) => !EXCLUDED.has(f));
    expect(files.sort(), "new couple route: add it to ROUTES").toEqual(Object.keys(ROUTES).sort());

    for (const [file, { module, methods }] of Object.entries(ROUTES)) {
      const exported = Object.keys(module).filter((k) => HTTP_METHODS.includes(k));
      expect(exported.sort(), `${file}: every exported method needs a test`).toEqual(Object.keys(methods).sort());
    }
  });

  it("the fixture is realistic: B's snapshot holds a row in every event-owned table", () => {
    for (const [table, rows] of Object.entries(bSnapshot)) expect(rows.length, table).toBeGreaterThan(0);
  });

  describe.each(Object.entries(ROUTES))("%s", (_file, { methods }) => {
    it.each(Object.entries(methods))("%s as event A leaves event B untouched and unseen", async (_method, run) => {
      await run();
      await expectBUntouched();
    });
  });

  it("rejects a request with no event header (middleware did not authenticate)", async () => {
    const res = await guestsRoute.GET(new NextRequest("http://localhost/api/couple/guests"), { params: NONE });
    expect(res.status).toBe(401);
  });
  // 0217: two equal organizers on ONE event. Neither may reset, remove or edit the other.
  it("an organizer edits only their own row, never the other organizer's of the same event", async () => {
    // Make room: the POST case above already added one (the cap is two per event).
    await admin.from("event_co_organizers").delete().eq("event_id", A.eventId).eq("access", "full");
    const mk = async (n: string) => {
      const { data, error } = await admin.rpc("create_event_organizer", {
        p_event_id: A.eventId, p_full_name: `${RUN} ${n}`, p_email: "o@example.com", p_party: "", p_phone: "", p_username: `${RUN}-pair-${n}`, p_password: "pair-password-1",
      });
      if (error) throw error;
      return data as string;
    };
    const one = await mk("one");
    const two = await mk("two");
    const asOne = (url: string, method: string, body?: unknown) =>
      new NextRequest(`http://localhost${url}`, {
        method,
        headers: { [COUPLE_EVENT_HEADER]: A.eventId, "x-couple-organizer-id": one, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const before = await adminRow("event_co_organizers", two);
    expect(before).not.toBeNull();

    // /organizers/me edits only the caller's own row (the old per-id /co-organizers routes no longer exist).
    const me = await organizersMeRoute.PATCH(asOne("/api/couple/organizers/me", "PATCH", { full_name: `${RUN} renamed`, email: "r@example.com", phone: "" }), { params: NONE });
    expect(me.status).toBe(200);
    expect((await adminRow("event_co_organizers", one))!.full_name).toBe(`${RUN} renamed`);
    const afterTwo = await adminRow("event_co_organizers", two);
    expect(afterTwo).not.toBeNull();
    expect(afterTwo!.full_name).toBe(before!.full_name);
    expect(afterTwo!.password_hash).toBe(before!.password_hash);
    expect(afterTwo!.email).toBe(before!.email);
    expect(afterTwo!.phone).toBe(before!.phone);

    // A forged id from another event finds no row.
    // (Event B already has two organizers: the cap is two per event.)
    const bId = await bCoOrganizer();
    const forged = await organizersMeRoute.PATCH(
      new NextRequest("http://localhost/api/couple/organizers/me", {
        method: "PATCH",
        headers: { [COUPLE_EVENT_HEADER]: A.eventId, "x-couple-organizer-id": bId, "content-type": "application/json" },
        body: JSON.stringify({ full_name: "Хакер", email: "h@example.com", phone: "" }),
      }),
      { params: NONE },
    );
    expect(forged.status).toBe(403);
    expect((await adminRow("event_co_organizers", bId))!.full_name).toBe(`${RUN} B Co`);
  });
});
