// lib/api/schemas/couple-planner.ts
//
// Couple dashboard planning tabs: agenda, checklist, event contact info and guest-count estimate, locations, notes.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { INVALID_JSON_ERROR } from "@/lib/api/schemas/messages";
import { NAME_MAX, TEXT_MAX, NOTE_CONTENT_MAX, QUANTITY_MAX, loadedUpdatedAt, name, optionalText, timeOfDay, dateOnly, noType, mapUrl } from "@/lib/api/schemas/primitives";

// ---------------------------------------------------------------------------
// Couple: agenda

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
