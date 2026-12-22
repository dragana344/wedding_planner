// lib/api/schemas/couple-guests.ts
//
// Couple dashboard guests and the invitation: guest edits, groups, sending, reminder, menu numbers, CSV import, invitation style.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { INVITATION_FONT_IDS, INVITATION_PALETTE_IDS } from "@/lib/couple/invitation-style";
import { ORIGINAL_PALETTE_ID } from "@/lib/couple/event-theme";
import { TEXT_MAX, PARTY_SIZE_MAX, uuid, loadedUpdatedAt, name, optionalText, noType } from "@/lib/api/schemas/primitives";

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

/**
 * A9: guests to email their invitation (one request stays well inside the
 * function timeout; the screen sends a longer list in parts). `resend`: also
 * to guests who already have it.
 */
export const guestsEmailBody = z.object({ guest_ids: z.array(uuid).min(1).max(200), resend: z.boolean().optional() });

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
