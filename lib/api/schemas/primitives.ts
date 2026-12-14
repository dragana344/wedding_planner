// lib/api/schemas/primitives.ts
//
// Shared primitives: caps, the uuid / password / slug / date / time building blocks and the `updated_at` guard.
// Imports nothing feature-specific; every feature module builds on this.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { UUID_RE, isUuid } from "@/lib/uuid";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@/lib/security/password";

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
export const CM_MAX = 100_000;

/** Any 8-4-4-4-12 hex UUID (Postgres' `uuid` input format, any version). */
export { UUID_RE, isUuid };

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

export const name = z.string().max(NAME_MAX);
/** Optional free-text field: the routes map `""`/`null`/missing to `null`. */
export const optionalText = (max: number) => z.string().max(max).nullable().optional();
/** A finite number (JSON cannot carry NaN/Infinity, but be explicit). */
export const finite = z.number().finite();
export const cm = finite.min(-CM_MAX).max(CM_MAX);
export const positiveCm = finite.positive().max(CM_MAX);
/** `<input type="time">` value ("HH:MM", optionally with seconds) or "". */
export const timeOfDay = z.string().regex(/^(?:(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?)?$/);
/** `<input type="date">` value ("YYYY-MM-DD") or "". */
export const dateOnly = z.string().regex(/^(?:\d{4}-\d{2}-\d{2})?$/);

/**
 * Marks the "full edit" branch of a PATCH union: it must not carry a `type`,
 * so a typed body with bad fields (e.g. `{ type: "status", rsvp_status: "x",
 * full_name: "..." }`) is rejected instead of falling through to a full edit.
 */
export const noType = { type: z.undefined().optional() };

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

// SEC-025 SR-11: only web links (or empty), never javascript:/data: URLs.
export const mapUrl = z
  .string()
  .max(2000)
  .refine((v) => v.trim() === "" || /^https?:\/\//i.test(v.trim()), "Линкот мора да почнува со http:// или https://.")
  .nullable()
  .optional();
