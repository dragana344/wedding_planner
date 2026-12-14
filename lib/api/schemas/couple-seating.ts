// lib/api/schemas/couple-seating.ts
//
// Couple dashboard seating: layout elements, groups, seats and drag-and-drop moves.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { NAME_MAX, ID_LIST_MAX, uuid, optionalText, finite, cm, positiveCm } from "@/lib/api/schemas/primitives";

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
