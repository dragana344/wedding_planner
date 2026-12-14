import { getReminderNotice } from "@/lib/couple/reminders";
import { ReminderHeadsUp } from "@/components/couple/ReminderHeadsUp";

/**
 * Loads the guests' reminder heads-up for the home page. The notice is advice:
 * if it cannot be loaded the page still works, without it.
 */
export async function ReminderHeadsUpSlot({ eventId }: { eventId: string }) {
  let notice: Awaited<ReturnType<typeof getReminderNotice>> = null;
  try {
    notice = await getReminderNotice(eventId);
  } catch (err) {
    console.error("Could not load the reminder heads-up", err);
  }
  return notice ? <ReminderHeadsUp notice={notice} /> : null;
}
