// Browser-side counterparts to the gated functions in lib/venue/events.ts
// (createEvent, updateEvent, deleteEvent, updateEventContactInfo,
// updateEventFinance) — these call the new /api/venue/events routes instead
// of writing to Supabase directly, attaching the manager-elevation token so
// the server can independently verify it (spec D2). No "server-only": this
// file is imported from "use client" components.
import type { CreateEventInput, UpdateEventInput, EventContactInfo, EventFinanceInfo, EventStatus } from "@/lib/venue/events";
import { reportElevationRejected } from "@/components/venue/shell/ManagerElevationContext";
import { LOCKED_MESSAGE } from "@/lib/entitlements/features";
import { STAFF_NAME_HEADER, encodeStaffName } from "@/lib/venue/staff-name";

const MANAGER_TOKEN_HEADER = "x-venue-manager-token";

/** Also used by lib/venue/reservations-client.ts, which also sends the staff member's typed name (decision 6). */
export async function post<T>(url: string, method: string, body: unknown, managerToken: string | null, staffName?: string | null): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (managerToken) headers[MANAGER_TOKEN_HEADER] = managerToken;
  if (staffName) headers[STAFF_NAME_HEADER] = encodeStaffName(staffName);
  const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // A 403 here means the server no longer honours this token (expired or
    // revoked) — tell the provider so the stale "Менаџер: X" badge and
    // gated controls clear instead of only surfacing this one error.
    // A locked plan feature is also a 403, but the manager login is still valid.
    if (response.status === 403 && data?.error !== LOCKED_MESSAGE) reportElevationRejected();
    throw new Error(data?.error ?? "Акцијата не успеа.");
  }
  return data as T;
}

/** The event's own menu, built in the new-event form; created with the event. */
export type NewEventCustomMenu = { name: string; item_ids: string[] };

export function createEventViaApi(
  input: CreateEventInput & { custom_menu?: NewEventCustomMenu | null },
  managerToken: string | null,
): Promise<{ id: string }> {
  return post("/api/venue/events", "POST", input, managerToken);
}

/** Whether the venue's plan includes the custom menu. Any failure counts as
 * enabled: the create itself still decides. */
export async function fetchNewEventCustomMenuEnabled(managerToken: string | null): Promise<boolean> {
  try {
    const headers: Record<string, string> = {};
    if (managerToken) headers[MANAGER_TOKEN_HEADER] = managerToken;
    const response = await fetch("/api/venue/events", { headers });
    if (!response.ok) return true;
    const data = (await response.json()) as { customMenuEnabled?: unknown };
    return data.customMenuEnabled !== false;
  } catch {
    return true;
  }
}

export async function updateEventViaApi(eventId: string, input: UpdateEventInput, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}`, "PATCH", input, managerToken);
}

/** Decision 4: the status alone — what stays open once the event has ended. */
export async function updateEventStatusViaApi(eventId: string, status: EventStatus, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}/status`, "PATCH", { status }, managerToken);
}

export async function deleteEventViaApi(eventId: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}`, "DELETE", undefined, managerToken);
}

export async function updateEventContactInfoViaApi(eventId: string, input: EventContactInfo, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}/contact`, "PATCH", input, managerToken);
}

export async function updateEventFinanceViaApi(eventId: string, input: EventFinanceInfo, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}/finance`, "PATCH", input, managerToken);
}

export async function regenerateEventPasswordViaApi(eventId: string, password: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}/regenerate-password`, "POST", { password }, managerToken);
}

// 0217: the couple's organizers, managed by the venue only.
export interface EventOrganizerRow {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  party?: "bride" | "groom" | null;
  username: string;
  created_at: string;
}

export async function listEventOrganizersViaApi(eventId: string, managerToken: string | null): Promise<EventOrganizerRow[]> {
  const data = await post<{ organizers: EventOrganizerRow[] }>(`/api/venue/events/${eventId}/organizers`, "GET", undefined, managerToken);
  return data.organizers;
}

export async function resetOrganizerPasswordViaApi(eventId: string, organizerId: string, password: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}/organizers/${organizerId}`, "PATCH", { password }, managerToken);
}

export async function removeOrganizerViaApi(eventId: string, organizerId: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}/organizers/${organizerId}`, "DELETE", undefined, managerToken);
}

// 0220: the shared old couple login (retired or active) next to the organizers.
export interface SharedLoginState {
  username: string;
  retired: boolean;
}

export async function loadEventOrganizersViaApi(
  eventId: string,
  managerToken: string | null,
): Promise<{ organizers: EventOrganizerRow[]; shared: SharedLoginState | null }> {
  const data = await post<{ organizers: EventOrganizerRow[]; shared?: SharedLoginState | null }>(`/api/venue/events/${eventId}/organizers`, "GET", undefined, managerToken);
  return { organizers: data.organizers, shared: data.shared ?? null };
}

export interface NewOrganizerInput {
  full_name: string;
  email: string;
  phone?: string;
  party?: "bride" | "groom" | "";
  username: string;
  password: string;
}

export async function createOrganizerViaApi(eventId: string, input: NewOrganizerInput, managerToken: string | null): Promise<EventOrganizerRow> {
  const data = await post<{ organizer: EventOrganizerRow }>(`/api/venue/events/${eventId}/organizers`, "POST", input, managerToken);
  return data.organizer;
}

export async function setSharedLoginRetiredViaApi(eventId: string, retired: boolean, managerToken: string | null): Promise<void> {
  await post(`/api/venue/events/${eventId}/organizers/shared-login`, "POST", { retired }, managerToken);
}
