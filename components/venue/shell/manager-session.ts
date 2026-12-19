import type { VenueManagerSession } from "./ManagerElevationContext";

// The manager's sign-in, kept for this browser tab only (sessionStorage), so a
// reload or a full navigation doesn't ask for the password again. It ends when
// the tab closes, after the server's four hours, when the server refuses the
// token, and with the venue's own sign-out. The token works only together with
// the venue's session cookie, so it opens nothing on its own.

const KEY = "kadesi.venue-manager";

type Stored = VenueManagerSession & { venueName: string };

export function readManagerSession(venueName: string): VenueManagerSession | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const { venueName: storedFor, ...session } = JSON.parse(raw) as Stored;
    // Another venue's sign-in in the same tab, or one that ran out.
    if (storedFor !== venueName || !session.token || !(new Date(session.expiresAt).getTime() > Date.now())) {
      sessionStorage.removeItem(KEY);
      return null;
    }
    return session;
  } catch {
    return null; // storage switched off, or not ours: sign in again
  }
}

export function keepManagerSession(venueName: string, session: VenueManagerSession): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...session, venueName } satisfies Stored));
  } catch {
    // The sign-in still works until the page is reloaded.
  }
}

/** Also called by every venue sign-out. */
export function forgetManagerSession(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}
