import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { sendReminderNow } from "@/lib/couple/reminders";

// 0219: "Прати сега" — the couple sends the reminder that is on hold (the date
// moved too close, or moved after it was sent). It goes out on the next cron run.
export const POST = withCoupleEvent(async ({ eventId }) => NextResponse.json(await sendReminderNow(eventId)), {
  feature: "reminders",
  fallbackError: "Не успеа праќањето на потсетникот.",
});
