import { COUPLE_ORGANIZER_ID_HEADER } from "@/lib/couple/session-verify";

/**
 * The id of the organizer login behind this request, or null for the shared
 * couple login. proxy.ts sets it from the session and strips any the browser
 * sent, so only its value reaches a route.
 */
export function organizerId(request: Request): string | null {
  const id = request.headers.get(COUPLE_ORGANIZER_ID_HEADER);
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}
