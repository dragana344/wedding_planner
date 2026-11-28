import type { SupabaseClient } from "@supabase/supabase-js";
import { parseSearchQuery, SEARCH_RESULT_LIMIT } from "@/lib/venue/search";
import type { EventStatus, EventType } from "@/lib/venue/events";
import type { ReservationStatus } from "@/lib/venue/reservations";
import { listUnseenSections } from "@/lib/venue/unseen-changes";
import type { SeenSection } from "@/lib/changes/types";

// Decision 7: Настани and Резервации search the database over every date
// (0185), not just the rows a screen happens to have loaded.

export interface EventSearchHit {
  id: string;
  couple_names: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  status: EventStatus;
  event_type: EventType;
  event_type_label: string | null;
  room_ids: string[];
  /** Change marks the venue hasn't seen yet, as on the list rows. */
  unseenSections: SeenSection[];
}

export interface ReservationSearchHit {
  id: string;
  guest_name: string;
  phone: string;
  date: string;
  start_time: string;
  end_time: string | null;
  party_size: number;
  status: ReservationStatus;
  room_id: string;
  event_id: string | null;
}

export interface SearchResult<T> {
  hits: T[];
  /** More matched than are shown: the staff member should type more. */
  limited: boolean;
  /** The text was a phone but the couple's phone is manager-only (0117): searched name, hall and date only. */
  phoneSkipped?: boolean;
}

function rpcArgs(venueId: string, query: string, today: string, digits: boolean) {
  const parsed = parseSearchQuery(query);
  if (!parsed) return null;
  return {
    parsed,
    args: {
      p_venue_id: venueId,
      p_words: parsed.words,
      p_alts: parsed.alts,
      p_digits: digits ? parsed.digits : null,
      p_day: parsed.date?.day ?? null,
      p_month: parsed.date?.month ?? null,
      p_year: parsed.date?.year ?? null,
      p_today: today,
      // One more than is shown, to know there are more.
      p_limit: SEARCH_RESULT_LIMIT + 1,
    },
  };
}

/**
 * A venue's events matching the typed text. `canSearchPhone` only for a
 * manager-elevated caller using the service-role client: the couple's phone
 * is manager-only, and the database refuses a phone search from anyone else.
 */
export async function searchEvents(
  venueId: string,
  query: string,
  today: string,
  client: SupabaseClient,
  options: { canSearchPhone?: boolean } = {},
): Promise<SearchResult<EventSearchHit>> {
  const call = rpcArgs(venueId, query, today, Boolean(options.canSearchPhone));
  if (!call) return { hits: [], limited: false };
  const { data, error } = await client.rpc("venue_search_events", call.args);
  if (error) throw error;
  const rows = (data ?? []) as Omit<EventSearchHit, "unseenSections">[];
  // The marks are a nicety on top of the hits: a failure there never hides the results.
  const unseen = rows.length > 0 ? await listUnseenSections(venueId, client).catch(() => new Map<string, SeenSection[]>()) : new Map<string, SeenSection[]>();
  return {
    hits: rows.slice(0, SEARCH_RESULT_LIMIT).map((hit) => ({ ...hit, unseenSections: unseen.get(hit.id) ?? [] })),
    limited: rows.length > SEARCH_RESULT_LIMIT,
    phoneSkipped: Boolean(call.parsed.digits) && !options.canSearchPhone,
  };
}

/** A venue's table reservations matching the typed text (staff can read their phones). */
export async function searchReservations(
  venueId: string,
  query: string,
  today: string,
  client: SupabaseClient,
): Promise<SearchResult<ReservationSearchHit>> {
  const call = rpcArgs(venueId, query, today, true);
  if (!call) return { hits: [], limited: false };
  const { data, error } = await client.rpc("venue_search_reservations", call.args);
  if (error) throw error;
  const rows = (data ?? []) as ReservationSearchHit[];
  return { hits: rows.slice(0, SEARCH_RESULT_LIMIT), limited: rows.length > SEARCH_RESULT_LIMIT };
}
