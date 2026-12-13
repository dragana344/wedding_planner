import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, withCoupleEvent } from "@/lib/api/handler";
import { EVENT_THEME_IDS } from "@/lib/couple/event-theme";
import { setEventThemeId } from "@/lib/couple/event-theme-server";

const THEME_ERROR = "Изберете една од понудените бои.";

// null is "the standard for the event's type". Anything else must be one of
// the approved ids (the column only bounds the shape).
const themeBody = z.object({ theme_id: z.union([z.enum(EVENT_THEME_IDS, { error: THEME_ERROR }), z.null()], { error: THEME_ERROR }) }, { error: THEME_ERROR });

// A colour is a plain last-write-wins setting, like the guest-count estimate
// without its stale check: two organizers saving different colours is not a
// conflict worth a 409. The memories period and a read-only venue are refused
// by withCoupleEvent for every write.
export const PATCH = withCoupleEvent(
  async ({ eventId, body, request }) => {
    try {
      await setEventThemeId(eventId, body.theme_id);
    } catch (error) {
      return errorResponse(error, "Не успеа зачувувањето на бојата.", request);
    }
    return NextResponse.json({ theme_id: body.theme_id });
  },
  { invalidJsonError: "Неважечко JSON тело", body: themeBody },
);
