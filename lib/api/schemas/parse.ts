// lib/api/schemas/parse.ts
//
// parseInput: the one place a route's schema result becomes a message.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";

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
