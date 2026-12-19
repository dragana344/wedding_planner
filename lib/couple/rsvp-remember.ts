import "server-only";
import { timingSafeEqual } from "crypto";
import { pseudonymize } from "@/lib/security/pseudonym";

// The shared link's memory of who answered (group B task 1): the browser keeps
// a signed token naming the answer it sent (localStorage, per invitation), so
// a later visit from the same phone updates the same guest instead of matching
// the typed name again. It never names a guest: the id inside is readable, and
// two answers under one listed name would show the same guest id, telling
// anyone with the link who is on the list (T0.6). Same
// shape as the greeting tickets (lib/couple/invite-greetings.ts), with its
// own signing purpose so neither can stand in for the other.

const REMEMBER_SECONDS = 180 * 24 * 60 * 60;

function signature(eventId: string, body: string): string {
  return pseudonymize(`rsvp-remember:${eventId}`, body);
}

export function issueRememberToken(eventId: string, answerId: string, now = Date.now()): string {
  const body = `${answerId}.${Math.floor(now / 1000) + REMEMBER_SECONDS}`;
  return `${body}.${signature(eventId, body)}`;
}

/** The answer a token names (a token from before 2026-12-19 names a guest), or null when it is malformed, expired or for another event. */
export function readRememberToken(eventId: string, token: string | null | undefined, now = Date.now()): string | null {
  if (!token) return null;
  const match = /^([0-9a-f-]{36})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return null;
  const [, id, expires, sig] = match;
  if (Number(expires) * 1000 < now) return null;
  const expected = Buffer.from(signature(eventId, `${id}.${expires}`));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null;
}
