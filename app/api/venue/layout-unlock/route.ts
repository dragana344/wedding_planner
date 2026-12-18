import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { verifyLayoutLockPassword } from "@/lib/venue/floorplan";
import { rememberLayoutUnlock } from "@/lib/venue/layout-unlock";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { requireOwnerElevation } from "@/lib/venue/manager-guard";
import { RATE_LIMITS, checkRateLimit, rateLimitedResponse } from "@/lib/security/rate-limit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, layoutUnlockBody } from "@/lib/api/schemas";
import { logSecurityEvent } from "@/lib/log";

// Opens the fixed layout (walls, columns, doors, room size) for this manager
// login. The owner, who sets the PIN in Поставки, doesn't type it.
export const POST = withPublic(
  async ({ request, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      if (!(await requireOwnerElevation(request, who.venueId))) {
        const limit = await checkRateLimit(RATE_LIMITS.layoutUnlock, who.venueId);
        if (!limit.ok) return rateLimitedResponse(limit);
        if (!(await verifyLayoutLockPassword(who.venueId, body.password ?? "", createServiceRoleClient()))) {
          logSecurityEvent("layout_unlock_failed", { venue_id: who.venueId });
          return NextResponse.json(
            { error: "Погрешна лозинка. Ако сè уште нема лозинка, сопственикот ја поставува во Поставки." },
            { status: 400 },
          );
        }
      }
      await rememberLayoutUnlock(request, who.venueId);
      return NextResponse.json({ ok: true });
    } catch (err) {
      return errorResponse(err, "Распоредот не можеше да се отклучи. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: layoutUnlockBody },
);
