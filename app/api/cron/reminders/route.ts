import { NextRequest, NextResponse } from "next/server";
import { runMenuAutoSend } from "@/lib/couple/menu-auto-send";
import { runDueReminders } from "@/lib/couple/reminders";
import { runReminderHeadsUps } from "@/lib/couple/reminder-heads-up";
import { errorFields, log } from "@/lib/log";
import { safeEqual } from "@/lib/security/safe-equal";
import { resolveOrigin } from "@/lib/origin";

// A10: Vercel Cron (vercel.json: one daily job for every hour from 7 to 20 UTC,
// because the Hobby plan allows no job more than once a day) calls this with
// `Authorization: Bearer $CRON_SECRET` to send the guests' reminder emails.
export const dynamic = "force-dynamic";
/** The longest a function may run (seconds, Vercel Hobby). */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(request.headers.get("authorization"), `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // The last minute is for finishing what is in flight and noting it, never for new emails.
  const stopAt = Date.now() + (maxDuration - 60) * 1000;
  const origin = resolveOrigin((name) => request.headers.get(name), process.env.NEXT_PUBLIC_SITE_URL);
  // Independent of the guest emails: it needs no mail setup.
  try {
    const { sent, held } = await runMenuAutoSend(new Date(), origin);
    log("info", "menu_auto_send", { sent: sent.length, held: held.length });
  } catch (err) {
    log("error", "menu_auto_send_failed", errorFields(err));
  }
  // The couple's heads-up (2-3 days before a reminder goes out) comes first and never holds the reminder back.
  let headsUps = 0;
  try {
    headsUps = (await runReminderHeadsUps(new Date(), origin)).filter((h) => h.emailed).length;
  } catch (err) {
    log("error", "reminder_heads_up_failed", errorFields(err));
  }
  try {
    const results = await runDueReminders(new Date(), origin, stopAt);
    const summary = {
      events: results.length,
      sent: results.reduce((n, r) => n + r.sent, 0),
      failed: results.reduce((n, r) => n + r.failed, 0),
      errors: results.filter((r) => r.error).length,
      headsUps,
    };
    log("info", "reminders_sent", summary);
    // Some event stopped half way (logged): the run counts as failed, so it is noticed.
    return NextResponse.json(summary, { status: summary.errors > 0 ? 500 : 200 });
  } catch (err) {
    log("error", "reminders_failed", errorFields(err));
    return NextResponse.json({ error: "Reminders failed" }, { status: 500 });
  }
}
