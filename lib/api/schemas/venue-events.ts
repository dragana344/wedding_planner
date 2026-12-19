// lib/api/schemas/venue-events.ts
//
// Venue events (manager or owner elevation required), reservations and the space-rule check.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { isCalendarDate } from "@/lib/date";
import { DEPOSIT_OVER_TOTAL_ERROR, PAID_BELOW_DEPOSIT_ERROR } from "@/lib/venue/event-finance";
import { EVENT_END_REQUIRED_ERROR, EVENT_START_REQUIRED_ERROR } from "@/lib/venue/event-end";
import { NAME_MAX, uuid, newPassword, timeOfDay } from "@/lib/api/schemas/primitives";
import { organizerCreateBody } from "@/lib/api/schemas/organizers";

// ---------------------------------------------------------------------------
// Venue events (gated: manager or owner elevation required — Plan 2)

export const EVENT_INPUT_REQUIRED_ERROR = "Внесете ги задолжителните податоци за настанот.";
const eventStatus = z.enum(["preparation", "confirmed", "in_progress", "completed", "cancelled"]);
const eventType = z.enum([
  "wedding", "birthday", "baptism", "graduation", "corporate", "anniversary", "family",
  "conference", "presentation", "seminar", "team_building", "new_year", "school", "baby_shower", "other",
]);
const eventContactsShape = {
  contact_email: z.string().max(254).nullable().optional(),
  contact_email_2: z.string().max(254).nullable().optional(),
  contact_phone: z.string().max(50).nullable().optional(),
};

// Bug fix (security review): create_event_credentials used to be called
// directly from the browser against an RPC grantable to any authenticated
// staff session (0111 revoked that grant) — credentials are now created
// server-side, inside the same manager-gated event-creation route, so this
// shape has to travel in the same request body as the rest of the event.
const eventCredentialsShape = {
  username: z.string({ error: EVENT_INPUT_REQUIRED_ERROR }).min(1).max(NAME_MAX),
  password: newPassword,
};

export const EVENT_DATE_INVALID_ERROR = "Внесете важечки датум (ГГГГ-ММ-ДД).";

// Final review finding: a malformed event_date (not even the right shape,
// or a calendar date that doesn't exist, e.g. 2026-02-30) used to pass this
// schema as any non-empty string, then fail deep in the database with a
// generic "couldn't save" message that never says why.
const eventDate = z.string({ error: EVENT_INPUT_REQUIRED_ERROR }).refine((v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  return isCalendarDate(v);
}, { error: EVENT_DATE_INVALID_ERROR });

// A room's starting table layout, resolved by the manager in the wizard
// (0141) — either a saved preset's snapshot or one built from scratch.
// Mirrors SnapshotElement (lib/venue/room-presets.ts); no id/room_id, since
// create_event_full mints fresh ids keyed by the room_layouts object's key.
const roomLayoutElementShape = z.object({
  element_type: z.enum(["table", "stage", "dance_floor", "bar_movable", "music", "photo_stage", "other"]),
  table_type_id: uuid.nullable(),
  x_cm: z.number(),
  y_cm: z.number(),
  width_cm: z.number().positive(),
  length_cm: z.number().positive(),
  rotation_deg: z.number(),
  label: z.string().nullable(),
  group_id: uuid.nullable(),
  table_role: z.enum(["guest", "couple", "head", "crew"]),
  // A round podium or stage (0145); without it here it was saved as a rectangle.
  shape: z.enum(["round", "rectangular"]).nullable().optional(),
});

// 0191: a new event has both times ("HH:MM", seconds allowed).
const requiredEventTime = (message: string) =>
  z.string({ error: message }).regex(/^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/, { error: message });

// An "Друго" event's own type name (0148); the server keeps it only for type "other".
const eventTypeLabel = z.string().trim().max(60).nullable().optional();

export const createEventBody = z
  .object(
    {
      couple_names: z.string({ error: EVENT_INPUT_REQUIRED_ERROR }).min(1).max(NAME_MAX),
      event_date: eventDate,
      start_time: requiredEventTime(EVENT_START_REQUIRED_ERROR),
      end_time: requiredEventTime(EVENT_END_REQUIRED_ERROR),
      event_type: eventType.optional(),
      event_type_label: eventTypeLabel,
      status: eventStatus.optional(),
      guest_count_estimate: z.number().int().min(0).nullable().optional(),
      room_ids: z.array(uuid).max(50),
      menu_template_ids: z.array(uuid).max(20),
      // Project A §1: chosen explicitly by the creation wizard; the column itself keeps a 'full' default (migration 0136's note).
      seating_mode: z.enum(["full", "mini"]).optional(),
      room_layouts: z.record(uuid, z.array(roomLayoutElementShape).max(200)).optional(),
      contacts: z.object(eventContactsShape),
      // Legacy shared login; optional once `organizers` is sent (0217).
      credentials: z.object(eventCredentialsShape).optional(),
      // 0217: the event's organizers (one required, a second optional), each with their own login.
      organizers: z.array(organizerCreateBody).min(1).max(2).optional(),
      // Optional, set in the same insert as the rest of the event (security
      // review fix — see CreateEventInput in lib/venue/events.ts for why
      // this isn't a follow-up updateEventFinanceViaApi call anymore).
      total_price: z.number().min(0).max(1e12).nullable().optional(),
      deposit_paid: z.number().min(0).max(1e12).nullable().optional(),
      price_per_guest: z.number().min(0).max(1e9).nullable().optional(),
      contracted_guests: z.number().int().min(0).max(100_000).nullable().optional(),
      // The event's own menu, built in the new-event form (plan feature "custom_menu").
      custom_menu: z
        .object({ name: z.string().trim().min(1).max(200), item_ids: z.array(uuid).max(200) })
        .nullable()
        .optional(),
    },
    { error: EVENT_INPUT_REQUIRED_ERROR },
  )
  // A price of 0 is a price: only an empty one leaves the deposit unchecked.
  .refine((v) => v.total_price == null || v.deposit_paid == null || v.deposit_paid <= v.total_price, {
    error: DEPOSIT_OVER_TOTAL_ERROR,
    path: ["deposit_paid"],
  })
  .refine((v) => v.credentials || v.organizers, { error: "Додадете организатор.", path: ["organizers"] });

export const updateEventBody = z.object(
  {
    couple_names: z.string({ error: EVENT_INPUT_REQUIRED_ERROR }).min(1).max(NAME_MAX),
    event_date: eventDate,
    // Nullable for older events without times: the database (0191) asks
    // for both only when the date, hours or halls change.
    start_time: z.string().nullable(),
    end_time: z.string().nullable(),
    status: eventStatus,
    event_type: eventType,
    event_type_label: eventTypeLabel,
    guest_count_estimate: z.number().int().min(0).nullable(),
    room_ids: z.array(uuid).max(50),
    added_menu_ids: z.array(uuid).max(20),
    removed_menu_ids: z.array(uuid).max(20),
    // Project A §4: null follows the venue-wide switch; true/false overrides it for this event.
    seating_self_edit_enabled: z.boolean().nullable(),
    // 0180: this event's own guest answer deadline; null follows the venue's default, left out keeps it.
    rsvp_deadline: eventDate.nullable().optional(),
    // 0186: a mini event's tables, chosen when it moves to another hall; left out keeps them.
    table_ids: z.array(uuid).max(200).nullable().optional(),
  },
  { error: EVENT_INPUT_REQUIRED_ERROR },
);

// Decision 4: the status alone, open after the event too.
export const updateEventStatusBody = z.object({ status: eventStatus }, { error: EVENT_INPUT_REQUIRED_ERROR });

export const updateEventContactBody = z.object(
  {
    contact_email: z.string().max(254).nullable(),
    contact_email_2: z.string().max(254).nullable(),
    contact_phone: z.string().max(50).nullable(),
  },
  { error: EVENT_INPUT_REQUIRED_ERROR },
);

export const updateEventFinanceBody = z
  .object(
    {
      total_price: z.number().min(0).max(1e12).nullable(),
      deposit_paid: z.number().min(0).max(1e12).nullable(),
      // 0182: from the per-guest calculator; null when the total was typed by hand.
      price_per_guest: z.number().min(0).max(1e9).nullable().optional(),
      contracted_guests: z.number().int().min(0).max(100_000).nullable().optional(),
      // 0187: "Платено вкупно", the deposit included; left out keeps it.
      amount_paid: z.number().min(0).max(1e12).nullable().optional(),
    },
    { error: EVENT_INPUT_REQUIRED_ERROR },
  )
  .refine((v) => v.amount_paid == null || v.deposit_paid === null || v.amount_paid >= v.deposit_paid, {
    error: PAID_BELOW_DEPOSIT_ERROR,
    path: ["amount_paid"],
  })
  // Final review finding: the form already blocks this, but the route
  // itself accepted any deposit regardless of the total price — a direct
  // API call could still save one, same class of gap client-only checks
  // always leave open.
  .refine((v) => v.total_price === null || v.deposit_paid === null || v.deposit_paid <= v.total_price, {
    error: DEPOSIT_OVER_TOTAL_ERROR,
    path: ["deposit_paid"],
  });

// ---------------------------------------------------------------------------
// Venue reservations (0174: cancel keeps the record, hard delete is separate)

export const reservationStatusBody = z.object({ status: z.enum(["reserved", "seated", "completed", "cancelled"]) });

/** PUT /api/venue/reservations/[id]/tables: a mini event's tables, replaced outright (decision 6: audited). */
export const reservationTablesBody = z.object({ table_ids: z.array(uuid).max(200) });

/** POST /api/venue/space-check: the space rule (0186) asked before saving. */
export const spaceCheckBody = z.object({
  kind: z.enum(["full", "mini", "reservation"]),
  room_ids: z.array(uuid).max(50),
  date: eventDate,
  start_time: timeOfDay.nullable(),
  end_time: timeOfDay.nullable(),
  table_ids: z.array(uuid).max(200).nullable().optional(),
  exclude_event_id: uuid.nullable().optional(),
  exclude_reservation_id: uuid.nullable().optional(),
});
