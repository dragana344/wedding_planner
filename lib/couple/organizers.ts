import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { PASSWORD_LENGTH_ERROR } from "@/lib/security/password";

// 0217: the couple's two equal organizers. Each has their OWN login (a row of
// event_co_organizers with access = 'full'), name / e-mail / phone, and the
// couple's rights over the whole event. A login changes only its own contact
// details and password; removing an organizer or resetting their password
// belongs to the venue (lib/venue), so one organizer cannot lock the other out.

export const MAX_ORGANIZERS = 2;
export const ORGANIZER_LIMIT_ERROR = "Најмногу двајца организатори по настан.";

export interface EventOrganizer {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  /** Weddings: "bride" or "groom" label; null otherwise. */
  party: "bride" | "groom" | null;
  username: string;
  created_at: string;
}

const COLUMNS = "id, full_name, email, phone, party, username, created_at";

const DB_MESSAGES = [PASSWORD_LENGTH_ERROR, "Корисничкото име е зафатено.", ORGANIZER_LIMIT_ERROR, "Внесете име и презиме.", "Внесете е-пошта.", "Оваа улога е веќе зафатена.", "Прво додадете барем еден организатор.", "Заедничката најава не постои."];

function userFacing(error: { message: string; code?: string }): Error {
  const known = DB_MESSAGES.find((m) => error.message.includes(m));
  if (known) return new Error(known);
  return Object.assign(new Error(error.message), { code: error.code });
}

export async function listOrganizers(eventId: string): Promise<EventOrganizer[]> {
  const { data, error } = await createServiceRoleClient()
    .from("event_co_organizers")
    .select(COLUMNS)
    .eq("event_id", eventId)
    .eq("access", "full")
    .order("created_at");
  if (error) throw error;
  return data as EventOrganizer[];
}

/** For the platform admin's event page: who can sign in, never their contact details. */
export interface OrganizerLogin {
  id: string;
  fullName: string;
  username: string;
  lockedUntil: string | null;
}

export async function listOrganizerLogins(eventId: string): Promise<OrganizerLogin[]> {
  const { data, error } = await createServiceRoleClient()
    .from("event_co_organizers")
    .select("id, full_name, username, locked_until")
    .eq("event_id", eventId)
    .eq("access", "full")
    .order("created_at");
  if (error) throw error;
  return (data ?? []).map((o) => ({ id: o.id, fullName: o.full_name ?? o.username, username: o.username, lockedUntil: o.locked_until }));
}

export async function createOrganizer(
  eventId: string,
  input: { full_name: string; email: string; phone?: string; party?: string | null; username: string; password: string },
  managerName: string | null = null,
): Promise<EventOrganizer> {
  const client = createServiceRoleClient();
  const { data: id, error } = await client.rpc("create_event_organizer", {
    p_event_id: eventId,
    p_full_name: input.full_name,
    p_email: input.email,
    p_phone: input.phone ?? "",
    p_party: input.party ?? "",
    p_username: input.username.trim(),
    p_password: input.password,
    p_manager_name: managerName,
  });
  if (error) throw userFacing(error);
  const { data, error: readError } = await client.from("event_co_organizers").select(COLUMNS).eq("id", id).single();
  if (readError) throw readError;
  return data as EventOrganizer;
}

/** The signed-in organizer's own contact details; false when the session is not a full organizer's. */
export async function updateOwnOrganizerProfile(
  eventId: string,
  organizerId: string,
  input: { full_name: string; email: string; phone?: string; party?: string | null },
): Promise<EventOrganizer | null> {
  const { data, error } = await createServiceRoleClient()
    .from("event_co_organizers")
    .update({ full_name: input.full_name, email: input.email.trim(), phone: input.phone?.trim() || null, party: input.party || null })
    .eq("id", organizerId)
    .eq("event_id", eventId)
    .eq("access", "full")
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return (data as EventOrganizer | null) ?? null;
}

/** Venue only: a new password for one organizer; that login's sessions end. Audited under the manager's name (0218). */
export async function resetOrganizerPasswordForVenue(eventId: string, id: string, password: string, managerName: string | null): Promise<boolean> {
  const { data, error } = await createServiceRoleClient().rpc("venue_reset_event_organizer", {
    p_event_id: eventId,
    p_id: id,
    p_password: password,
    p_manager_name: managerName,
  });
  if (error) throw userFacing(error);
  return data === true;
}

/** Venue only: removes one organizer's login (their sessions go with it). Audited under the manager's name (0218). */
export async function removeOrganizerForVenue(eventId: string, id: string, managerName: string | null): Promise<boolean> {
  const { data, error } = await createServiceRoleClient().rpc("venue_remove_event_organizer", {
    p_event_id: eventId,
    p_id: id,
    p_manager_name: managerName,
  });
  if (error) throw error;
  return data === true;
}

/** The shared couple login's state for the venue: its username and whether it is retired (0220). */
export async function getSharedLoginState(eventId: string): Promise<{ username: string; retired: boolean } | null> {
  const { data, error } = await createServiceRoleClient().from("event_credentials").select("username, retired_at").eq("event_id", eventId).maybeSingle();
  if (error) throw error;
  return data ? { username: data.username as string, retired: data.retired_at !== null } : null;
}

/** Venue only: retire the shared login (needs an organizer) or bring it back. Audited under the manager's name. */
export async function setSharedLoginRetiredForVenue(eventId: string, retired: boolean, managerName: string | null): Promise<void> {
  const { error } = await createServiceRoleClient().rpc("venue_set_shared_login_retired", {
    p_event_id: eventId,
    p_retired: retired,
    p_manager_name: managerName,
  });
  if (error) throw userFacing(error);
}
