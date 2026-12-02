import { NextResponse } from "next/server";
import { NOT_AUTHENTICATED_ERROR, withCoupleEvent } from "@/lib/api/handler";
import { couplePasswordChangeBody } from "@/lib/api/schemas";
import { PASSWORD_CHANGE_LOCKED_ERROR, WRONG_CURRENT_PASSWORD_ERROR, changeCouplePassword } from "@/lib/couple/account";
import { logSecurityEvent } from "@/lib/log";
import { RATE_LIMITS, checkRateLimit, clientIp, rateLimitedResponse } from "@/lib/security/rate-limit";

// Group D 4b: "Смени лозинка" on the Сметка page. The session's own login
// only — the couple's main login, or a co-organizer changing theirs. Every
// other device signed in with that login is signed out; this one stays.
// Stays open in the read-only period after the event: it protects the
// account, it is not planning data.
export const POST = withCoupleEvent(
  async ({ request, eventId, body }) => {
    const limit = await checkRateLimit(RATE_LIMITS.couplePasswordChange, `${eventId}:${clientIp(request)}`);
    if (!limit.ok) {
      if (limit.status === 429) logSecurityEvent("couple_password_change_rate_limited", { event_id: eventId });
      return rateLimitedResponse(limit);
    }

    const token = request.cookies.get("couple_session")?.value;
    if (!token) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const result = await changeCouplePassword(eventId, token, { currentPassword: body.current_password, newPassword: body.new_password });
    if ("errorCode" in result) {
      if (result.errorCode === "session") return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
      logSecurityEvent(result.errorCode === "locked" ? "couple_password_change_locked" : "couple_password_change_failed", { event_id: eventId });
      return result.errorCode === "locked"
        ? NextResponse.json({ error: PASSWORD_CHANGE_LOCKED_ERROR }, { status: 429 })
        : NextResponse.json({ error: WRONG_CURRENT_PASSWORD_ERROR }, { status: 400 });
    }
    logSecurityEvent("couple_password_changed", { event_id: eventId });
    return NextResponse.json({ ok: true });
  },
  { body: couplePasswordChangeBody, allowAfterEvent: true, fallbackError: "Не успеа промената на лозинката." },
);
