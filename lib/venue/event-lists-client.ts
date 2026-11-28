// Browser-side readers for the venue's event lists and search (decisions 1
// and 7): Настани's pages, the calendar's visible range, the counts and the
// search boxes all come from the /api/venue routes, never "every event". No
// "server-only": imported from "use client" components.
import type { EventDetail } from "@/lib/venue/events";
import type { EventCounts, EventListView } from "@/lib/venue/event-windows";
import type { EventSearchHit, ReservationSearchHit, SearchResult } from "@/lib/venue/venue-search";

const MANAGER_TOKEN_HEADER = "x-venue-manager-token";

async function get<T>(url: string, options: { token?: string | null; signal?: AbortSignal } = {}): Promise<T> {
  const response = await fetch(url, {
    headers: options.token ? { [MANAGER_TOKEN_HEADER]: options.token } : undefined,
    signal: options.signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Податоците не можеа да се вчитаат.");
  return data as T;
}

export function fetchEventsPage(view: EventListView, offset: number, signal?: AbortSignal) {
  return get<{ events: EventDetail[]; hasMore: boolean }>(`/api/venue/events/list?view=${view}&offset=${offset}`, { signal });
}

/** One event by id, or null when it is gone (deleted) or not this venue's. */
export async function fetchEventById(id: string): Promise<EventDetail | null> {
  const { events } = await get<{ events: EventDetail[] }>(`/api/venue/events/list?id=${encodeURIComponent(id)}`);
  return events[0] ?? null;
}

export async function fetchEventsInRange(from: string, to: string, signal?: AbortSignal): Promise<EventDetail[]> {
  return (await get<{ events: EventDetail[] }>(`/api/venue/events/range?from=${from}&to=${to}`, { signal })).events;
}

export async function fetchEventCounts(): Promise<EventCounts> {
  return (await get<{ counts: EventCounts }>("/api/venue/events/counts")).counts;
}

/** With a manager's token the couple's phone is searched too. */
export function searchEventsViaApi(q: string, token: string | null, signal?: AbortSignal) {
  return get<SearchResult<EventSearchHit>>(`/api/venue/events/search?q=${encodeURIComponent(q)}`, { token, signal });
}

export function searchReservationsViaApi(q: string, signal?: AbortSignal) {
  return get<SearchResult<ReservationSearchHit>>(`/api/venue/reservations/search?q=${encodeURIComponent(q)}`, { signal });
}
