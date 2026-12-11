// lib/couple/session-verify.ts
import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { hashSessionToken } from "@/lib/couple/session-hash";
import { eventAccessPhase, type CoupleAccessPhase, type CoupleAccessRow } from "@/lib/couple/access";

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_LOOKUP_TIMEOUT_MS = 3000;
export const SESSION_DURATION_MS = 30 * DAY_MS;
export const SESSION_MAX_AGE_MS = 90 * DAY_MS;

// Middleware validates the session on every couple request. Sliding the
// expiry on each of those would write to the database per request; renew at
// most once a day instead (SEC-008).
const RENEW_WHEN_REMAINING_BELOW_MS = SESSION_DURATION_MS - DAY_MS;

/**
 * Set by proxy.ts for an organizer's session: the id of that login, absent for
 * the shared couple login.
 * The id only, never a name; the browser's own copy is stripped.
 */
export const COUPLE_ORGANIZER_ID_HEADER = "x-couple-organizer-id";

export type CoupleSession = {
  eventId: string;
  /** The organizer login behind the session; null for the shared login. */
  organizerId: string | null;
  /** Where the event is in the couple's access life cycle (lib/couple/access.ts). */
  phase: Exclude<CoupleAccessPhase, "closed">;
  /** The venue is read-only (group E decision 4): the couple's panel is too. */
  venueReadOnly: boolean;
};

/** A valid session, or a valid one refused because the event's access has closed. */
export type CoupleSessionCheck = { session: CoupleSession } | { closed: true };

export async function validateAndRenewCoupleSession(token: string): Promise<CoupleSession | null> {
  const result = await checkCoupleSession(token);
  return result && "session" in result ? result.session : null;
}

/**
 * Same as validateAndRenewCoupleSession, but tells a closed event apart
 * from a missing/expired session, so proxy.ts can explain why the couple
 * was signed out.
 */
export async function checkCoupleSession(token: string): Promise<CoupleSessionCheck | null> {
  const client = createServiceRoleClient();
  const tokenHash = await hashSessionToken(token);

  // No fallback lookup by the raw value: that would let a leaked hash be
  // replayed as a cookie. Sessions created by the previous app version in the
  // minutes between migration 0032 and the app deploy simply need a new login.
  // REL-004: middleware awaits this on every couple request; bound it (the
  // abort also stops supabase-js's retries) so a stalled database cannot hang
  // the whole couple area.
  // events(venues(restriction)) joins onto this same lookup (no extra round
  // trip): admin spec D8 refuses a blocked venue's couple sessions, and a
  // read-only venue makes the couple's panel read-only (0205). The event's
  // access columns ride on the same join (group A task 2).
  const { data } = await client
    .from("couple_sessions")
    .select(
      "event_id, expires_at, created_at, event_co_organizers(id, access), events(event_date, couple_access_until, couple_access_extended_until, personal_data_erased_at, venues(restriction), event_credentials(retired_at))",
    )
    .eq("token", tokenHash)
    .abortSignal(AbortSignal.timeout(SESSION_LOOKUP_TIMEOUT_MS))
    .maybeSingle();

  if (!data) return null;
  type Credentials = { retired_at: string | null };
  const event = (data as unknown as { events: (CoupleAccessRow & { venues: { restriction: string } | null; event_credentials: Credentials | Credentials[] | null }) | null }).events;
  if (!event || !event.venues || event.venues.restriction === "blocked") return null;
  // 0226/0220: a session of a side-limited co-organizer (retired) or of the
  // retired shared login is refused even if it was created a moment before
  // the retirement (the login itself already refuses them; this closes the race).
  const organizerRow = data.event_co_organizers as unknown as { id: string; access: string } | null;
  if (organizerRow && organizerRow.access !== "full") return null;
  if (!organizerRow) {
    const credentials = Array.isArray(event.event_credentials) ? event.event_credentials[0] : event.event_credentials;
    if (credentials?.retired_at) return null;
  }
  const expiresAt = new Date(data.expires_at).getTime();
  if (expiresAt <= Date.now()) return null;
  // SEC-025 SR-06: sliding renewal never extends a session past 90 days from
  // login; then the couple signs in again.
  if (Date.now() - new Date(data.created_at).getTime() > SESSION_MAX_AGE_MS) return null;
  const phase = eventAccessPhase(event);
  if (phase === "closed") return { closed: true };

  if (expiresAt - Date.now() < RENEW_WHEN_REMAINING_BELOW_MS) {
    const newExpiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();
    await client.from("couple_sessions").update({ expires_at: newExpiresAt }).eq("token", tokenHash);
  }

  const organizer = organizerRow;
  return {
    session: { eventId: data.event_id, organizerId: organizer?.id ?? null, phase, venueReadOnly: event.venues.restriction === "read_only" },
  };
}

export async function deleteCoupleSession(token: string): Promise<void> {
  const client = createServiceRoleClient();
  await client.from("couple_sessions").delete().eq("token", await hashSessionToken(token));
}
