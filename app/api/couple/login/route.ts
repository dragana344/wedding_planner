// app/api/couple/login/route.ts
import { NextRequest, NextResponse } from "next/server";
import { INVALID_INPUT_ERROR, INVALID_JSON_ERROR, loginBody, parseInput } from "@/lib/api/schemas";
import { verifyCoupleLogin } from "@/lib/couple/auth";
import { createCoupleSession } from "@/lib/couple/session-token";
import { withRequestLog } from "@/lib/api/handler";
import { errorFields, log, logSecurityEvent } from "@/lib/log";
import { RATE_LIMITS, checkRateLimit, clientIp, rateLimitedResponse } from "@/lib/security/rate-limit";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { ACCESS_CLOSED_MESSAGE, BLOCKED_VENUE_COUPLE_MESSAGE, eventAccessPhase, type CoupleAccessRow } from "@/lib/couple/access";

// SEC-022: one answer for a wrong password, an unknown username and a locked
// account, so the response never confirms that a username exists.
const LOGIN_FAILED_MESSAGE =
  "Неточно корисничко име или лозинка. По повеќе неуспешни обиди најавата привремено се блокира — обидете се повторно за неколку минути.";

export async function POST(request: NextRequest) {
  return withRequestLog(request, () => login(request));
}

async function login(request: NextRequest) {
  // SEC-002: 10 attempts per minute per IP across all usernames (the DB
  // lockout covers one username); fails closed if the limiter is down.
  const limit = await checkRateLimit(RATE_LIMITS.coupleLogin, clientIp(request));
  if (!limit.ok) {
    if (limit.status === 429) logSecurityEvent("couple_login_rate_limited");
    return rateLimitedResponse(limit);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: INVALID_JSON_ERROR }, { status: 400 });
  }
  // A non-object body keeps "Неважечко JSON тело"; a missing/empty username
  // or password keeps "Задолжителни се корисничкото име и лозинката.".
  const parsed = parseInput(loginBody, rawBody, INVALID_INPUT_ERROR);
  if (!parsed.success) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { username, password } = parsed.data;

  const result = await verifyCoupleLogin(username, password);
  if ("errorCode" in result) {
    logSecurityEvent(result.errorCode === "locked" ? "couple_login_locked" : "couple_login_failed");
    return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });
  }

  // Credentials are otherwise valid; two reasons can still keep the couple
  // out. Checked via the service role: RLS on events/venues is
  // staff-scoped and would not answer for an anon caller anyway.
  // Fail closed: a lookup error must not fall through to "not blocked" and
  // let the login proceed — throwing here (same as the credential check's
  // own `if (error) throw error` above) reaches withRequestLog's catch,
  // which logs it and rethrows so Next.js answers its own generic 500,
  // before any session is ever created.
  const { data: eventState, error: eventStateError } = await createServiceRoleClient()
    .from("events")
    .select("event_date, couple_access_until, couple_access_extended_until, personal_data_erased_at, venues(restriction)")
    .eq("id", result.eventId)
    .single();
  if (eventStateError) throw eventStateError;
  const event = eventState as unknown as CoupleAccessRow & { venues: { restriction: string } | null };
  // Group A task 2: the couple's access ends some months after the event
  // (lib/couple/access.ts); an erased event is closed too. Checked first, so
  // a closed or erased event never hears that its invitation still works.
  if (eventAccessPhase(event) === "closed") {
    logSecurityEvent("couple_login_access_closed", { event_id: result.eventId });
    return NextResponse.json({ error: ACCESS_CLOSED_MESSAGE }, { status: 403 });
  }
  // Admin spec D8: a blocked venue's couples lose access, with the clear
  // message of group E decision 4 (a read-only venue's couples sign in;
  // their panel is read-only, 0205).
  if (event.venues?.restriction === "blocked") {
    logSecurityEvent("couple_login_blocked_venue", { event_id: result.eventId });
    return NextResponse.json({ error: BLOCKED_VENUE_COUPLE_MESSAGE }, { status: 403 });
  }

  // Couple change marks only count after the first login. Co-organizers log in
  // here too. A failure must not block the login: log it and carry on.
  const { error: firstLoginError } = await createServiceRoleClient().rpc("record_couple_first_login", { p_event_id: result.eventId });
  if (firstLoginError) log("error", "couple_first_login_record_failed", { event_id: result.eventId, ...errorFields(firstLoginError) });

  logSecurityEvent("couple_login_succeeded", { event_id: result.eventId, ...(result.side ? { organizer_side: result.side } : {}) });

  const { token, expiresAt } = await createCoupleSession(result.eventId, result.organizerId);
  const response = NextResponse.json({ ok: true });
  response.cookies.set("couple_session", token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return response;
}
