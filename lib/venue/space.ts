// lib/venue/space.ts
//
// The venue's one space rule (decision 3, migration 0186), as the database
// enforces it: a full event takes the whole hall for its time span; a mini
// event and table reservations claim only their tables. The database
// refuses a booking with no space (SQLSTATE 23P01, hint "space_conflict",
// a Macedonian message naming what is in the way); the forms ask the same
// question first through venue_space_check to show it before saving.
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";

export const SPACE_CONFLICT_HINT = "space_conflict";

/** What is being booked: a full event (whole hall), a mini event, or a table reservation. */
export type SpaceKind = "full" | "mini" | "reservation";

export interface SpaceCheckInput {
  kind: SpaceKind;
  room_ids: string[];
  date: string;
  start_time: string | null;
  end_time: string | null;
  /** The tables a mini event or reservation would hold. */
  table_ids?: string[] | null;
  /** On edit: the booking itself (an event also excludes its mini reservation). */
  exclude_event_id?: string | null;
  exclude_reservation_id?: string | null;
}

/** The database's refusal as a plain Error (shown to staff as is), or null for any other error. */
export function spaceConflictError(err: unknown): Error | null {
  if (typeof err !== "object" || err === null) return null;
  const { hint, message } = err as { hint?: unknown; message?: unknown };
  return hint === SPACE_CONFLICT_HINT && typeof message === "string" ? new Error(message) : null;
}

/** Throws the database's space message when that is what failed, else the error itself. */
export function rethrowSpaceConflict(err: unknown): never {
  throw spaceConflictError(err) ?? err;
}

/** What is in the way, as the message to show, or null when there is space. */
export async function checkSpace(
  venueId: string,
  input: SpaceCheckInput,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<string | null> {
  if (input.room_ids.length === 0 || !input.date) return null;
  const { data, error } = await client.rpc("venue_space_check", {
    p_venue_id: venueId,
    p_kind: input.kind,
    p_room_ids: input.room_ids,
    p_date: input.date,
    p_start: input.start_time || null,
    p_end: input.end_time || null,
    p_table_ids: input.table_ids && input.table_ids.length > 0 ? input.table_ids : null,
    p_exclude_event_id: input.exclude_event_id ?? null,
    p_exclude_reservation_id: input.exclude_reservation_id ?? null,
  });
  if (error) throw error;
  return (data as string | null) ?? null;
}

/** "Масата 3 е зафатена во тоа време." / "Масите 3, 4 се зафатени во тоа време." (same wording as the database). */
export function tablesTakenMessage(numbers: (number | null)[]): string {
  const names = numbers
    .slice()
    .sort((a, b) => (a ?? Infinity) - (b ?? Infinity))
    .map((n) => (n == null ? "без број" : String(n)));
  return names.length === 1 ? `Масата ${names[0]} е зафатена во тоа време.` : `Масите ${names.join(", ")} се зафатени во тоа време.`;
}
