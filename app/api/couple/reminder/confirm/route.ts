import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { confirmReminder } from "@/lib/couple/reminders";

// 0216: "Остави како што е" — the couple confirms the reminder time in the heads-up window.
export const POST = withCoupleEvent(async ({ eventId }) => NextResponse.json(await confirmReminder(eventId)), {
  feature: "reminders",
  fallbackError: "Не успеа потврдувањето на потсетникот.",
});
