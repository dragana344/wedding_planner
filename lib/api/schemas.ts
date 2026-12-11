// lib/api/schemas.ts
//
// Request schemas for every API route (SEC-004). Each route declares the
// shape of its JSON body / dynamic params here, and the handler wrapper
// (lib/api/handler.ts) rejects anything else with a 400 *before* any
// database call is made.
//
// Conventions:
// - `z.object` strips unknown keys, so only whitelisted fields ever reach a
//   lib function (and from there an insert/update).
// - Optional text fields accept `string | null | undefined` exactly as the
//   routes did before; routes keep their own `|| null` / `?? default`
//   normalisation so valid input produces the same writes as before.
// - Issues use the route's default invalid-input message unless a schema
//   attaches its own (`{ error: "..." }`), which lets a route keep a message
//   it already returned for that field before validation existed.
// - Caps are generous: they bound abuse, not normal use. Names/titles/labels
//   200 chars, free-text notes/messages 5000, the notes page body 50 000,
//   party size 1..50, quantities 1..100 000, money 0..1e12.

import { z } from "zod";
import { DEPOSIT_OVER_TOTAL_ERROR, PAID_BELOW_DEPOSIT_ERROR } from "@/lib/venue/events";
import { EVENT_END_REQUIRED_ERROR, EVENT_START_REQUIRED_ERROR } from "@/lib/venue/event-end";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@/lib/security/password";
import { INVITATION_FONT_IDS, INVITATION_PALETTE_IDS } from "@/lib/couple/invitation-style";
import { ORIGINAL_PALETTE_ID } from "@/lib/couple/event-theme";

// ---------------------------------------------------------------------------
// Messages

/** Default 400 message for a couple route whose body fails validation. */
export const INVALID_INPUT_ERROR = "Неважечки податоци.";
/** Default 400 message for a couple route whose `[id]` param is not a UUID. */
export const INVALID_ID_ERROR = "Неважечки идентификатор.";
export const INVALID_JSON_ERROR = "Неважечко JSON тело";
export const ROOM_ID_REQUIRED_ERROR = "room_id е задолжителен.";

// ---------------------------------------------------------------------------
// Primitives

export const NAME_MAX = 200;
export const TEXT_MAX = 5000;
export const NOTE_CONTENT_MAX = 50_000;
// No cap for guests (group B decision 3) beyond the database's own check
// (0033: party_size <= 100), so a typo like 500 is still refused.
export const PARTY_SIZE_MAX = 100;
export const QUANTITY_MAX = 100_000;
export const MONEY_MAX = 1_000_000_000_000;
export const ID_LIST_MAX = 500;
/** Seating coordinates/sizes are in centimetres; 1 km is far beyond any room. */
const CM_MAX = 100_000;

/** Any 8-4-4-4-12 hex UUID (Postgres' `uuid` input format, any version). */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * Throws unless every value is a UUID. Used by lib code that interpolates
 * ids into a PostgREST filter string, as a second line of defence behind the
 * route schemas.
 */
export function assertUuids(values: readonly unknown[], message = "Invalid id."): asserts values is string[] {
  for (const value of values) {
    if (!isUuid(value)) throw new Error(message);
  }
}

export const uuid = z.string().regex(UUID_RE);

/** Any password being set (venue, manager, couple, organizer): lib/security/password.ts. */
export const newPassword = z
  .string({ error: PASSWORD_LENGTH_ERROR })
  .min(MIN_PASSWORD_LENGTH, { error: PASSWORD_LENGTH_ERROR })
  .max(200, { error: "Лозинката е предолга." });

/**
 * Public invitation slugs are base64url of 9 random bytes (12 chars); the
 * format is checked loosely so a slug-shaped value is the only thing that
 * reaches the lookup.
 */
export const SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;

const name = z.string().max(NAME_MAX);
/** Optional free-text field: the routes map `""`/`null`/missing to `null`. */
const optionalText = (max: number) => z.string().max(max).nullable().optional();
/** A finite number (JSON cannot carry NaN/Infinity, but be explicit). */
const finite = z.number().finite();
const cm = finite.min(-CM_MAX).max(CM_MAX);
const positiveCm = finite.positive().max(CM_MAX);
/** `<input type="time">` value ("HH:MM", optionally with seconds) or "". */
const timeOfDay = z.string().regex(/^(?:(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?)?$/);
/** `<input type="date">` value ("YYYY-MM-DD") or "". */
const dateOnly = z.string().regex(/^(?:\d{4}-\d{2}-\d{2})?$/);

/**
 * Marks the "full edit" branch of a PATCH union: it must not carry a `type`,
 * so a typed body with bad fields (e.g. `{ type: "status", rsvp_status: "x",
 * full_name: "..." }`) is rejected instead of falling through to a full edit.
 */
const noType = { type: z.undefined().optional() };

/**
 * Group D decision 3: the `updated_at` the form loaded the row with. A save
 * made from an older version is refused with a 409 (lib/api/stale.ts); left
 * out, nothing is checked.
 */
export const loadedUpdatedAt = z
  .string()
  .max(64)
  .refine((v) => !Number.isNaN(Date.parse(v)))
  .optional();

// ---------------------------------------------------------------------------
// Params

export const idParams = z.object({ id: uuid });
export const subtaskParams = z.object({ id: uuid, subtaskId: uuid });
export const slugParams = z.object({ slug: z.string().regex(SLUG_RE) });

/** `?room_id=` for the seating GET/DELETE routes. */
export const roomIdQuery = z
  .string({ error: ROOM_ID_REQUIRED_ERROR })
  .min(1, { error: ROOM_ID_REQUIRED_ERROR })
  .regex(UUID_RE, { error: INVALID_ID_ERROR });

// ---------------------------------------------------------------------------
// Couple: agenda

// SEC-025 SR-11: only web links (or empty), never javascript:/data: URLs.
const mapUrl = z
  .string()
  .max(2000)
  .refine((v) => v.trim() === "" || /^https?:\/\//i.test(v.trim()), "Линкот мора да почнува со http:// или https://.")
  .nullable()
  .optional();

/** 0211: 'restaurant' = every guest sees the item; 'all_day' = only guests who are with the couple all day. */
export const AGENDA_AUDIENCES = ["restaurant", "all_day"] as const;

const agendaFields = z.object({
  ...noType,
  // Left out on an edit = unchanged; on a new item = 'restaurant'.
  audience: z.enum(AGENDA_AUDIENCES).optional(),
  time: timeOfDay.nullable().optional(),
  title: name,
  location: optionalText(NAME_MAX),
  // 0156: the place's address and map link live on the agenda item.
  address: optionalText(500),
  map_url: mapUrl,
  notes: optionalText(TEXT_MAX),
});
export const agendaCreateBody = agendaFields;
export const agendaUpdateBody = z.union([
  z.object({ type: z.literal("move"), direction: z.enum(["up", "down"]) }),
  agendaFields.extend({ updated_at: loadedUpdatedAt }),
]);

// ---------------------------------------------------------------------------
// Couple: budget

export const BUDGET_CATEGORY_IDS = [
  "catering",
  "photography",
  "videography",
  "flowers_decor",
  "music_entertainment",
  "attire",
  "invitations_stationery",
  "transportation",
  "other",
] as const;

export const BUDGET_PAID_BY_MAX = 60;
export const BUDGET_PAYMENT_NOTE_MAX = 200;
// The database takes amounts below MONEY_MAX (0201 and the items' own checks), not MONEY_MAX itself.
const budgetMoney = finite.min(0).lt(MONEY_MAX);

export const budgetItemBody = z.object({
  category: z.enum(BUDGET_CATEGORY_IDS),
  custom_label: optionalText(NAME_MAX),
  name,
  estimated_amount: budgetMoney.nullable().optional(),
  // "Платено досега" becomes the line's first payment: the same limits as a payment's.
  paid_amount: budgetMoney.nullable().optional(),
  paid_by: optionalText(BUDGET_PAID_BY_MAX),
  payment_date: dateOnly.nullable().optional(),
  notes: optionalText(TEXT_MAX),
});
// 0201: what is paid lives in the line's payments, so an edit carries only
// the line's own fields (z.object drops the rest) and the version it loaded.
export const budgetItemUpdateBody = budgetItemBody
  .omit({ paid_amount: true, paid_by: true, payment_date: true })
  .extend({ updated_at: loadedUpdatedAt });

export const budgetPaymentParams = z.object({ id: uuid, paymentId: uuid });
export const budgetPaymentBody = z.object({
  amount: finite.positive({ error: "Внесете износ поголем од 0." }).lt(MONEY_MAX),
  paid_on: dateOnly.nullable().optional(),
  paid_by: optionalText(BUDGET_PAID_BY_MAX),
  note: optionalText(BUDGET_PAYMENT_NOTE_MAX),
});
export const budgetPaymentUpdateBody = budgetPaymentBody.extend({ updated_at: loadedUpdatedAt });

// ---------------------------------------------------------------------------
// Couple: checklist

const checklistFields = z.object({
  ...noType,
  title: name,
  due_date: dateOnly.nullable().optional(),
});
export const checklistCreateBody = checklistFields;
export const checklistUpdateBody = z.union([
  z.object({ type: z.literal("toggle"), is_done: z.boolean() }),
  checklistFields.extend({ updated_at: loadedUpdatedAt }),
]);
export const subtaskCreateBody = z.object({ title: name });
export const subtaskUpdateBody = z.union([
  z.object({ is_done: z.boolean() }),
  z.object({ title: name, updated_at: loadedUpdatedAt }),
]);

// ---------------------------------------------------------------------------
// Couple: event contact info and guest-count estimate

export const contactInfoBody = z.object(
  {
    contact_email: optionalText(254),
    contact_email_2: optionalText(254),
    contact_phone: optionalText(50),
    updated_at: loadedUpdatedAt,
  },
  { error: INVALID_JSON_ERROR },
);

export const GUEST_COUNT_ERROR = "Бројот на гости мора да биде не-негативен број.";
export const guestCountBody = z.object(
  {
    guest_count_estimate: z
      .number({ error: GUEST_COUNT_ERROR })
      .int({ error: GUEST_COUNT_ERROR })
      .min(0, { error: GUEST_COUNT_ERROR })
      .max(QUANTITY_MAX, { error: GUEST_COUNT_ERROR })
      .nullable(),
    updated_at: loadedUpdatedAt,
  },
  { error: INVALID_JSON_ERROR },
);

// ---------------------------------------------------------------------------
// Couple: guests

export const RSVP_STATUSES = ["invited", "confirmed", "declined", "pending", "later"] as const;
export const GUEST_SIDES = ["bride", "groom", "shared"] as const;
/** 0229: a guest's free-text group / family name; trimmed and capped (the DB checks 1..60 after normalising). */
export const GUEST_GROUP_MAX = 60;
/** 0211: 'all_day' guests see the whole programme, 'restaurant_only' guests only the restaurant items. */
export const GUEST_ATTENDANCES = ["all_day", "restaurant_only"] as const;

const partySize = z.number().int().min(1).max(PARTY_SIZE_MAX);

const guestFields = z.object({
  ...noType,
  full_name: name,
  phone: optionalText(50),
  // Typed by the couple for guests without the app, e.g. grandparents (A6).
  email: optionalText(254),
  party_size: partySize.nullable().optional(),
  invited_party_size: partySize.nullable().optional(),
  notes: optionalText(TEXT_MAX),
  // "" is tolerated (the route maps it to null) as it was before.
  side: z.union([z.enum(GUEST_SIDES), z.literal("")]).nullable().optional(),
  // Left out on an edit = unchanged; on a new guest = 'all_day'.
  attendance: z.enum(GUEST_ATTENDANCES).optional(),
  // 0229: left out on an edit = unchanged; ""/null clears it.
  group_name: optionalText(GUEST_GROUP_MAX),
});
export const guestCreateBody = guestFields;
/** 0229: one answer for a whole group — "all of the Петровски family: all day / only the restaurant". */
export const guestGroupAttendanceBody = z.object({
  group: z.string().trim().min(1).max(GUEST_GROUP_MAX),
  attendance: z.enum(GUEST_ATTENDANCES),
});
export const guestUpdateBody = z.union([
  z.object({ type: z.literal("status"), rsvp_status: z.enum(RSVP_STATUSES) }),
  z.object({ type: z.literal("side"), side: z.enum(GUEST_SIDES).nullable() }),
  z.object({
    type: z.literal("menus"),
    counts: z.record(uuid, z.number().int().min(1).max(PARTY_SIZE_MAX)),
    // 0181: children eating no adult menu; left out keeps the stored number.
    no_meal_count: z.number().int().min(0).max(PARTY_SIZE_MAX).optional(),
  }),
  // 0179: "Поканети лица" (null clears it).
  z.object({ type: z.literal("invited"), invited_party_size: partySize.nullable() }),
  guestFields.extend({ updated_at: loadedUpdatedAt }),
]);

export const INVITATION_CHANNELS = ["whatsapp", "viber", "sms", "email", "link"] as const;

/** A9: guests the couple just sent the invitation to, and how. */
export const guestsSentBody = z.object({
  guest_ids: z.array(uuid).min(1).max(1000),
  channel: z.enum(INVITATION_CHANNELS),
});

/** A9: guests to email their invitation (one request stays well inside the function timeout). */
export const guestsEmailBody = z.object({ guest_ids: z.array(uuid).min(1).max(200) });

/** 0217: a full organizer's contact details. Name is required, e-mail and phone are optional. */
const organizerContact = {
  full_name: z.string().trim().min(1, { error: "Внесете име и презиме." }).max(120, { error: "Името е предолго." }),
  // E-mail is required (client decision 2026-12-10), phone is optional.
  email: z.string().trim().min(1, { error: "Внесете е-пошта." }).max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { error: "Внесете валидна е-пошта." }),
  phone: z.string().trim().max(40, { error: "Телефонот е предолг." }).optional(),
  /** Weddings only: which of the two organizers this is (a label, the rights are equal). */
  party: z.union([z.enum(["bride", "groom"]), z.literal("")]).nullable().optional(),
};
/** A full organizer (0217): own login, the couple's rights. At most two per event. */
export const organizerCreateBody = z.object({
  ...organizerContact,
  username: z
    .string()
    .trim()
    .regex(/^[\p{L}\p{N}._-]{3,60}$/u, { error: "Корисничкото име: 3–60 букви, бројки, точка, цртичка." }),
  password: newPassword,
});
/** The signed-in organizer's own contact details. */
export const organizerProfileBody = z.object(organizerContact);

/** A10: when the guests' reminder goes out (ISO time), or switched off. */
export const reminderBody = z.object({
  send_at: z.string().refine((v) => !Number.isNaN(Date.parse(v)), { error: "Неважечко време за потсетникот." }),
  enabled: z.boolean(),
});

/** The couple's optional free-text allergy summary, sent along with the final menu numbers. */
/** 0182: `estimate` is the unanswered guests' part per menu id, required (server-side) while anyone hasn't answered. */
export const menuNumbersSendBody = z.object({
  allergy_summary: optionalText(2000),
  estimate: z.record(uuid, z.number().int().min(0).max(10_000)).nullable().optional(),
});

/** A CSV the couple uploads (A20); ~1 MB is thousands of guests. */
export const guestImportBody = z.object({ csv: z.string().max(1_000_000, { error: "Датотеката е преголема." }) });

// ---------------------------------------------------------------------------
// Couple: invitation

/** Matches the invitation editor's `maxLength` on the message textarea. */
export const INVITATION_MESSAGE_MAX = 300;

export const invitationBody = z.object({
  // Not restricted to INVITATION_TEMPLATE_IDS: an unknown id has always been
  // accepted and rendered with the default template (getInvitationTemplate),
  // so only its shape and length are bounded.
  template_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  message: optionalText(INVITATION_MESSAGE_MAX),
  // 0222: only the approved fonts and palettes; null is the template's own,
  // left out is unchanged.
  font_id: z.enum(INVITATION_FONT_IDS).nullable().optional(),
  palette_id: z.enum([...INVITATION_PALETTE_IDS, ORIGINAL_PALETTE_ID]).nullable().optional(),
  updated_at: loadedUpdatedAt,
});

// ---------------------------------------------------------------------------
// Couple: locations

export const locationBody = z.object({
  label: name,
  address: optionalText(500),
  map_url: mapUrl,
});
export const locationUpdateBody = locationBody.extend({ updated_at: loadedUpdatedAt });

// ---------------------------------------------------------------------------
// Couple: notes

export const noteBody = z.object({
  title: optionalText(NAME_MAX),
  content: z.string().max(NOTE_CONTENT_MAX).nullable().optional(),
});
export const noteUpdateBody = noteBody.extend({ updated_at: loadedUpdatedAt });

// ---------------------------------------------------------------------------
// Couple: seating

export const LAYOUT_ELEMENT_TYPES = ["table", "stage", "dance_floor", "bar_movable", "music", "photo_stage", "other"] as const;
export const TABLE_ROLES = ["guest", "couple", "head"] as const;

/**
 * The only fields a new layout element may carry. `event_id` (sent by the
 * shared seating component) is dropped here and re-set from the session.
 */
export const seatingElementCreateBody = z.object({
  room_id: uuid,
  element_type: z.enum(LAYOUT_ELEMENT_TYPES),
  table_type_id: uuid.nullable().optional(),
  x_cm: cm,
  y_cm: cm,
  width_cm: positiveCm,
  length_cm: positiveCm,
  label: optionalText(NAME_MAX),
  table_role: z.enum(TABLE_ROLES).optional(),
});

export const SEATING_UPDATE_TYPE_ERROR = "Непознат тип на ажурирање.";
export const seatingElementUpdateBody = z.discriminatedUnion(
  "type",
  [
    z.object({ type: z.literal("position"), x_cm: cm, y_cm: cm }),
    z.object({ type: z.literal("size"), width_cm: positiveCm, length_cm: positiveCm }),
    z.object({ type: z.literal("rotation"), rotation_deg: finite.min(-3600).max(3600) }),
    z.object({ type: z.literal("label"), label: optionalText(NAME_MAX) }),
  ],
  { error: SEATING_UPDATE_TYPE_ERROR },
);

export const roomIdBody = z.object({ room_id: uuid });

export const seatingGroupBody = z.object({ room_id: uuid, element_ids: z.array(uuid).min(2).max(ID_LIST_MAX) });
export const groupDeleteQuery = z.object({ room_id: uuid, group_id: uuid });

export const SEAT_DUPLICATE_ERROR = "Две лица не можат да седат на исто столче.";
export const SEATS_MAX = 1000;
const seatRow = z.object({
  seat_number: z.number().int().min(1).max(SEATS_MAX),
  guest_id: uuid.nullable().optional(),
  guest_name: z.string().max(NAME_MAX).nullable().optional(),
});
export const seatsPutBody = z
  .object({
    room_id: uuid,
    layout_element_id: uuid,
    seats: z.array(seatRow).max(SEATS_MAX),
    /** The table's list as the client loaded it; a different list on the server → 409. */
    expected: z.array(seatRow).max(SEATS_MAX).optional(),
  })
  .refine((b) => new Set(b.seats.map((s) => s.seat_number)).size === b.seats.length, { error: SEAT_DUPLICATE_ERROR });

/** The seating rail's drag-and-drop: assign (no `from_*`) or move (with) one guest to one seat. */
export const seatMoveBody = z.object({
  room_id: uuid,
  guest_id: uuid,
  to_element_id: uuid,
  to_seat_number: z.number().int().min(1).max(SEATS_MAX),
  from_element_id: uuid.nullable().optional(),
  from_seat_number: z.number().int().min(1).max(SEATS_MAX).nullable().optional(),
});

// ---------------------------------------------------------------------------
// Couple: login

export const LOGIN_REQUIRED_ERROR = "Задолжителни се корисничкото име и лозинката.";
export const loginBody = z.object(
  {
    username: z.string({ error: LOGIN_REQUIRED_ERROR }).min(1, { error: LOGIN_REQUIRED_ERROR }).max(NAME_MAX),
    password: z.string({ error: LOGIN_REQUIRED_ERROR }).min(1, { error: LOGIN_REQUIRED_ERROR }).max(1000),
  },
  { error: INVALID_JSON_ERROR },
);

// ---------------------------------------------------------------------------
// Venue manager elevation

export const MANAGER_ELEVATION_REQUIRED_ERROR = "Задолжителни се името и лозинката.";
export const managerElevationBody = z.object(
  {
    name: z.string({ error: MANAGER_ELEVATION_REQUIRED_ERROR }).min(1, { error: MANAGER_ELEVATION_REQUIRED_ERROR }).max(NAME_MAX),
    password: z.string({ error: MANAGER_ELEVATION_REQUIRED_ERROR }).min(1, { error: MANAGER_ELEVATION_REQUIRED_ERROR }).max(1000),
  },
  { error: INVALID_JSON_ERROR },
);
export const managerDeauthorizeBody = z.object(
  { token: z.string({ error: INVALID_JSON_ERROR }).min(1) },
  { error: INVALID_JSON_ERROR },
);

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
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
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
  table_role: z.enum(["guest", "couple", "head"]),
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
  .refine((v) => !v.total_price || !v.deposit_paid || v.deposit_paid <= v.total_price, {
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
// Public: RSVP (Macedonian messages: guests read them, A18)

export const RSVP_REQUIRED_ERROR = "Внесете име и одговор.";
export const RSVP_INVALID_ERROR = "Неважечки податоци во одговорот.";
export const RSVP_NOT_FOUND_ERROR = "Поканата не е пронајдена.";
export const RSVP_FAILED_ERROR = "Одговорот не е испратен. Обидете се повторно.";
export const RSVP_ANSWERS = ["confirmed", "declined", "later"] as const;
const PARTY_SIZE_ERROR = `Бројот на лица мора да е цел број од 1 до ${PARTY_SIZE_MAX}.`;
const CHILDREN_MAX = PARTY_SIZE_MAX;

const householdNames = z.array(z.string().max(NAME_MAX, { error: "Името е предолго." }), { error: RSVP_INVALID_ERROR }).max(PARTY_SIZE_MAX, { error: RSVP_INVALID_ERROR });

export const rsvpBody = z
  .object(
    {
      // Optional only with a personal link's token, which names the guest (A1).
      full_name: z.string({ error: RSVP_REQUIRED_ERROR }).max(NAME_MAX, { error: "Името е предолго." }).optional(),
      guest_token: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/, { error: RSVP_INVALID_ERROR }).optional(),
      status: z.enum(RSVP_ANSWERS, { error: RSVP_INVALID_ERROR }).optional(),
      // The yes/no body a page opened before `status` existed still sends.
      attending: z.boolean({ error: RSVP_REQUIRED_ERROR }).optional(),
      party_size: z
        .number({ error: PARTY_SIZE_ERROR })
        .int({ error: PARTY_SIZE_ERROR })
        .min(1, { error: PARTY_SIZE_ERROR })
        .max(PARTY_SIZE_MAX, { error: PARTY_SIZE_ERROR })
        .optional(),
      children_count: z.number().int().min(0).max(CHILDREN_MAX, { error: RSVP_INVALID_ERROR }).optional(),
      menu_counts: z.record(uuid, z.number().int().min(1).max(PARTY_SIZE_MAX), { error: RSVP_INVALID_ERROR }).optional(),
      // 0181: of the children, how many eat no adult menu.
      no_meal_count: z.number().int().min(0).max(CHILDREN_MAX, { error: RSVP_INVALID_ERROR }).optional(),
      allergies: z.string().max(300, { error: "Алергиите се предолги (најмногу 300 знаци)." }).nullable().optional(),
      comment: z.string().max(500, { error: "Коментарот е предолг (најмногу 500 знаци)." }).nullable().optional(),
      // 0179: the people coming with the guest, a phone that helps the shared
      // link find them, and this browser's token from an earlier answer.
      household_names: householdNames.optional(),
      phone: z.string().max(50, { error: RSVP_INVALID_ERROR }).nullable().optional(),
      remember: z.string().max(200, { error: RSVP_INVALID_ERROR }).nullable().optional(),
    },
    { error: RSVP_REQUIRED_ERROR },
  )
  .refine((body) => body.full_name !== undefined || body.guest_token !== undefined, { error: RSVP_REQUIRED_ERROR })
  .refine((body) => body.status !== undefined || body.attending !== undefined, { error: RSVP_REQUIRED_ERROR });

/** Decision 7: the couple types in an answer a guest gave them (same fields as the guest's form). */
export const coupleAnswerBody = z.object(
  {
    status: z.enum(RSVP_ANSWERS, { error: RSVP_INVALID_ERROR }),
    party_size: z.number({ error: PARTY_SIZE_ERROR }).int({ error: PARTY_SIZE_ERROR }).min(1, { error: PARTY_SIZE_ERROR }).max(PARTY_SIZE_MAX, { error: PARTY_SIZE_ERROR }).optional(),
    children_count: z.number().int().min(0).max(CHILDREN_MAX, { error: RSVP_INVALID_ERROR }).optional(),
    menu_counts: z.record(uuid, z.number().int().min(1).max(PARTY_SIZE_MAX), { error: RSVP_INVALID_ERROR }).optional(),
    no_meal_count: z.number().int().min(0).max(CHILDREN_MAX, { error: RSVP_INVALID_ERROR }).optional(),
    allergies: z.string().max(300, { error: "Алергиите се предолги (најмногу 300 знаци)." }).nullable().optional(),
    comment: z.string().max(500, { error: "Коментарот е предолг (најмногу 500 знаци)." }).nullable().optional(),
    household_names: householdNames.optional(),
    // Group D decision 3: the guest's `updated_at` when "Внеси одговор" opened.
    updated_at: loadedUpdatedAt,
  },
  { error: RSVP_INVALID_ERROR },
);

/** "Да се провери": whose a pending answer is — a listed guest, a new guest, or nobody's. */
export const answerResolveBody = z.union([
  // 0184: `mode` answers "Овој гостин има понов одговор": apply anyway, or only link it.
  z.object({ action: z.literal("guest"), guest_id: uuid, mode: z.enum(["apply", "link"]).optional() }),
  z.object({ action: z.literal("new") }),
  z.object({ action: z.literal("ignore") }),
]);

/** A16: "Каде седам?" by name on the shared invitation. */
export const seatLookupBody = z.object(
  { name: z.string({ error: "Внесете име и презиме." }).trim().min(1, { error: "Внесете име и презиме." }).max(NAME_MAX, { error: "Името е предолго." }) },
  { error: "Внесете име и презиме." },
);

// ---------------------------------------------------------------------------
// Public: venue contact form and demo request

export const CONTACT_REQUIRED_ERROR = "Внесете име, е-пошта и порака.";
export const CONTACT_TOO_LONG_ERROR = "Името, е-поштата или пораката се предолги.";
const requiredContactText = (max: number) =>
  z
    .string({ error: CONTACT_REQUIRED_ERROR })
    .refine((v) => v.trim().length > 0, { error: CONTACT_REQUIRED_ERROR })
    .refine((v) => v.length <= max, { error: CONTACT_TOO_LONG_ERROR });
export const contactMessageBody = z.object(
  {
    name: requiredContactText(NAME_MAX),
    email: requiredContactText(254),
    message: requiredContactText(TEXT_MAX),
  },
  { error: CONTACT_REQUIRED_ERROR },
);

// /signup's "request a demo" form (self-signup is closed: the team sets each
// venue up). Same checks as the contact form; the message is optional.
export const DEMO_REQUIRED_ERROR = "Внесете име, локал, град, телефон и е-пошта.";
export const DEMO_EMAIL_ERROR = "Внесете важечка е-пошта.";
const requiredDemoText = (max: number) =>
  z
    .string({ error: DEMO_REQUIRED_ERROR })
    .refine((v) => v.trim().length > 0, { error: DEMO_REQUIRED_ERROR })
    .refine((v) => v.length <= max, { error: CONTACT_TOO_LONG_ERROR });
export const demoRequestBody = z.object(
  {
    name: requiredDemoText(NAME_MAX),
    venue_name: requiredDemoText(NAME_MAX),
    city: requiredDemoText(100),
    phone: requiredDemoText(50),
    email: z
      .string({ error: DEMO_REQUIRED_ERROR })
      .trim()
      .min(1, { error: DEMO_REQUIRED_ERROR })
      .max(254, { error: CONTACT_TOO_LONG_ERROR })
      .email({ error: DEMO_EMAIL_ERROR }),
    message: z.string().max(TEXT_MAX, { error: CONTACT_TOO_LONG_ERROR }).optional(),
  },
  { error: DEMO_REQUIRED_ERROR },
);

// ---------------------------------------------------------------------------
// Support tickets (venue + couple dashboards): one submission shape shared
// by both routes.

export const SUPPORT_TICKET_REQUIRED_ERROR = "Внесете име, проблем и опис.";
const requiredSupportText = (max: number) =>
  z
    .string({ error: SUPPORT_TICKET_REQUIRED_ERROR })
    .refine((v) => v.trim().length > 0, { error: SUPPORT_TICKET_REQUIRED_ERROR })
    .refine((v) => v.length <= max, { error: CONTACT_TOO_LONG_ERROR });
export const supportTicketBody = z.object(
  {
    name: requiredSupportText(NAME_MAX),
    problem: requiredSupportText(NAME_MAX),
    description: requiredSupportText(TEXT_MAX),
  },
  { error: SUPPORT_TICKET_REQUIRED_ERROR },
);

export const SUPPORT_REPLY_REQUIRED_ERROR = "Внесете порака.";
/** A reply in a support ticket's thread (requester side). */
export const supportReplyBody = z.object(
  {
    body: z
      .string({ error: SUPPORT_REPLY_REQUIRED_ERROR })
      .refine((v) => v.trim().length > 0, { error: SUPPORT_REPLY_REQUIRED_ERROR })
      .refine((v) => v.length <= TEXT_MAX, { error: "Пораката е предолга." })
      .transform((v) => v.trim()),
  },
  { error: SUPPORT_REPLY_REQUIRED_ERROR },
);

/** The venue closes ("done") or reopens ("in_progress") a couple's ticket it handles (0206). */
export const venueTicketStatusBody = z.object({ status: z.enum(["in_progress", "done"]) }, { error: INVALID_INPUT_ERROR });

// ---------------------------------------------------------------------------
// Venue privacy (DATA-006). `confirm` is what the staff member typed; the
// route compares it with the couple's names / the venue name.

const confirmText = z.string().max(400);
export const privacyEraseEventBody = z.object({ event_id: uuid, confirm: confirmText });
export const privacyDeleteAccountBody = z.object({ confirm: confirmText });

// ---------------------------------------------------------------------------
// Owner-only manager management (Plan 3)

export const ADD_MANAGER_REQUIRED_ERROR = "Внесете име и лозинка.";
export const addManagerBody = z.object(
  {
    name: z.string({ error: ADD_MANAGER_REQUIRED_ERROR }).min(1).max(NAME_MAX),
    password: newPassword,
  },
  { error: ADD_MANAGER_REQUIRED_ERROR },
);

export const CURRENT_PASSWORD_REQUIRED_ERROR = "Внесете ја тековната лозинка.";

// Final review finding: a manager could change their own password without
// proving they know the current one — anyone at an unattended computer with
// a manager already logged in could lock the real manager out.
export const changeManagerPasswordBody = z.object(
  {
    currentPassword: z.string({ error: CURRENT_PASSWORD_REQUIRED_ERROR }).min(1, { error: CURRENT_PASSWORD_REQUIRED_ERROR }),
    newPassword,
  },
  { error: PASSWORD_LENGTH_ERROR },
);

/** Group D 4b: the couple (or an organizer) changes their own password on "Сметка". */
export const couplePasswordChangeBody = z.object({
  current_password: z.string({ error: CURRENT_PASSWORD_REQUIRED_ERROR }).min(1, { error: CURRENT_PASSWORD_REQUIRED_ERROR }).max(1000),
  new_password: newPassword,
});

export const regenerateEventPasswordBody = z.object(
  { password: newPassword },
  { error: PASSWORD_LENGTH_ERROR },
);

// ---------------------------------------------------------------------------
// Venue reservations (0174: cancel keeps the record, hard delete is separate)

export const reservationStatusBody = z.object({ status: z.enum(["reserved", "seated", "completed", "cancelled"]) });

/** PUT /api/venue/reservations/[id]/tables: a mini event's tables, replaced outright (decision 6: audited). */
export const reservationTablesBody = z.object({ table_ids: z.array(uuid).max(200) });

/** POST /api/venue/rooms/[id]/layout-history: one step of the floor plan's undo/redo (0189). */
export const roomLayoutStepBody = z.object({ step: z.enum(["undo", "redo"]) });

// ---------------------------------------------------------------------------
// Halls, floor plans, table types and menus: manager routes only (0190)

const cmPositive = z.number().finite().positive().max(CM_MAX);
const shortText = (max: number) => z.string().max(max);

/** POST /api/venue/rooms and PATCH /api/venue/rooms/[id] (name, place and/or size). */
export const roomCreateBody = z.object({
  name: shortText(NAME_MAX),
  address: shortText(1000).nullish(),
  map_url: shortText(2048).nullish(),
});
export const roomPatchBody = z.object({
  name: shortText(NAME_MAX).optional(),
  address: shortText(1000).nullish(),
  map_url: shortText(2048).nullish(),
  width_cm: cmPositive.optional(),
  height_cm: cmPositive.optional(),
});

/** A table type of a hall (POST .../table-types, PATCH .../table-types/[id]). */
export const tableTypeBody = z.object({
  name: shortText(NAME_MAX).min(1),
  shape: z.enum(["round", "rectangular"]),
  seats: z.number().int().positive().max(1000),
  width_cm: cmPositive,
  length_cm: cmPositive,
  quantity: z.number().int().min(0).max(QUANTITY_MAX),
});

const fixedType = z.enum(["wall", "pillar", "door", "bar_fixed", "entrance", "wc", "other"]);
const movableType = z.enum(["table", "stage", "dance_floor", "bar_movable", "music", "photo_stage", "other"]);

/** POST /api/venue/rooms/[id]/elements: one new floor-plan element. */
export const roomElementCreateBody = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("fixed"),
    element_type: fixedType,
    x_cm: cm,
    y_cm: cm,
    width_cm: cmPositive,
    height_cm: cmPositive,
    label: shortText(NAME_MAX).nullish(),
  }),
  z.object({
    kind: z.literal("movable"),
    element_type: movableType,
    table_type_id: uuid.nullish(),
    x_cm: cm,
    y_cm: cm,
    width_cm: cmPositive,
    length_cm: cmPositive,
    label: shortText(NAME_MAX).nullish(),
    table_role: z.enum(["guest", "couple", "head", "crew"]).optional(),
    shape: z.enum(["round", "rectangular"]).nullish(),
  }),
]);

/** PATCH /api/venue/rooms/[id]/elements/[elementId]: moved, resized or rotated. */
export const roomElementPatchBody = z.object({
  kind: z.enum(["fixed", "movable"]),
  x_cm: cm.optional(),
  y_cm: cm.optional(),
  width_cm: cmPositive.optional(),
  length_cm: cmPositive.optional(),
  height_cm: cmPositive.optional(),
  rotation_deg: z.number().finite().min(-3600).max(3600).optional(),
});

/** POST /api/venue/rooms/[id]/presets: save the plan under a name (the hall's current one, or the wizard's `elements`). */
export const roomPresetSaveBody = z.object({
  name: shortText(60),
  elements: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
});

/** POST /api/venue/menus/items and PATCH /api/venue/menus/items/[id]. */
export const menuItemBody = z.object({
  course: z.enum(["starter", "main", "dessert", "other"]),
  name: shortText(NAME_MAX).min(1),
  allergen_tags: z.array(shortText(60)).max(50),
  is_vegetarian: z.boolean(),
  is_vegan: z.boolean(),
  price: z.number().finite().min(0).max(MONEY_MAX).nullable(),
  photo_path: shortText(500).nullish(),
});

/** POST /api/venue/menus/templates and PATCH /api/venue/menus/templates/[id]: a package with its dishes. */
export const menuTemplateBody = z.object({
  name: shortText(NAME_MAX).min(1),
  description: shortText(TEXT_MAX).nullish(),
  item_ids: z.array(uuid).max(ID_LIST_MAX),
});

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

// ---------------------------------------------------------------------------
// Parsing helper

export type ParseResult<T> = { success: true; data: T } | { success: false; error: string };

/**
 * Parses `value` with `schema`. On failure returns the first issue's message:
 * the schema's own message when it declares one, else `defaultMessage`.
 */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown, defaultMessage: string): ParseResult<T> {
  const result = schema.safeParse(value, { error: () => defaultMessage });
  if (result.success) return { success: true, data: result.data };
  return { success: false, error: result.error.issues[0]?.message ?? defaultMessage };
}
