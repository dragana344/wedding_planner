import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { allergyKey, currentMenuNumbers } from "@/lib/couple/menu-submissions";
import { todayIn, VENUE_TIME_ZONE } from "@/lib/date";
import { errorFields, log } from "@/lib/log";
import { daysUntil, timelineStage } from "@/lib/menu-timeline";
import { DEFAULT_RSVP_DEADLINE_DAYS, effectiveRsvpDeadline, minusDays } from "@/lib/rsvp-deadline";

/** Days before the event when the numbers go out automatically (lib/menu-timeline.ts stage "auto_send"). */
const AUTO_SEND_DAYS = 15;

/**
 * Sends the final menu numbers for events 15 days out (or less) that the
 * couple never sent: confirmed guests' real counts, plus (0182) the guests
 * still without an answer as the prefilled estimate — stored apart and
 * shown as "проценка" — with their count. Safe to run twice: the insert itself refuses an event
 * that already has a submission. Cancelled events are skipped; one event
 * failing is logged and does not stop the rest.
 *
 * A deadline later than 15 days out moves the send: nothing goes while the
 * guests can still answer (up to and including the deadline day), then the
 * first run after it sends — on the event day at the latest. A deadline 15
 * days out or earlier changes nothing.
 */
export async function runMenuAutoSend(now: Date): Promise<{ sent: string[] }> {
  const client = createServiceRoleClient();
  const today = todayIn(VENUE_TIME_ZONE, now);
  const horizon = new Date(`${today}T00:00:00Z`);
  horizon.setUTCDate(horizon.getUTCDate() + 15);

  const { data, error } = await client
    .from("events")
    .select("id, event_date, created_at, rsvp_deadline, venues(rsvp_deadline_days), event_menu_submissions(id)")
    .is("personal_data_erased_at", null)
    .neq("status", "cancelled")
    .gte("event_date", today)
    .lte("event_date", horizon.toISOString().slice(0, 10))
    .order("event_date", { ascending: true });
  if (error) throw error;

  const sent: string[] = [];
  for (const event of data ?? []) {
    const submissions = event.event_menu_submissions as { id: string }[] | null;
    const stage = timelineStage({
      eventDate: event.event_date,
      createdDate: todayIn(VENUE_TIME_ZONE, new Date(event.created_at)),
      today,
      sent: (submissions ?? []).length > 0,
    });
    if (stage !== "auto_send" || daysUntil(event.event_date, today) < 0) continue;
    const venue = event.venues as unknown as { rsvp_deadline_days: number | null } | null;
    const deadline = effectiveRsvpDeadline(event.event_date, event.rsvp_deadline, venue?.rsvp_deadline_days ?? DEFAULT_RSVP_DEADLINE_DAYS);
    if (deadline > minusDays(event.event_date, AUTO_SEND_DAYS) && today <= deadline && today < event.event_date) continue;

    try {
      const { numbers, notDone, allergyNotes, prefill, answers } = await currentMenuNumbers(event.id);
      if (numbers.menus.length === 0) continue;
      const estimatedTotal = notDone.length > 0 ? Object.values(prefill).reduce((a, b) => a + b, 0) : 0;
      const { data: inserted, error: insertError } = await client.rpc("insert_auto_menu_submission", {
        p_event_id: event.id,
        p_counts: Object.fromEntries(numbers.menus.map((m) => [m.id, m.count])),
        p_titles: Object.fromEntries(numbers.menus.map((m) => [m.id, m.name])),
        p_total: numbers.total,
        p_unanswered: notDone.length,
        // An auto-send means the couple never finished, so there's no couple
        // summary to speak of — only ever the raw fallback, same as a manual
        // send the couple left blank.
        p_allergy_notes: allergyNotes.length > 0 ? allergyNotes : null,
        p_no_meal: numbers.noMeal ?? 0,
        p_estimated_counts: notDone.length > 0 ? prefill : null,
        p_estimated_total: estimatedTotal,
        p_allergy_key: allergyKey(event.id, allergyNotes),
        p_estimated_people: notDone.length > 0 ? answers.unansweredPeople : null,
      });
      if (insertError) throw insertError;
      if (inserted) sent.push(event.id);
    } catch (err) {
      log("error", "menu_auto_send_failed", { event_id: event.id, ...errorFields(err) });
    }
  }
  return { sent };
}
