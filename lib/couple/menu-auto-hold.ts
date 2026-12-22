import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { recordAudit } from "@/lib/audit";
import { emailConfigured, sendEmail } from "@/lib/email";
import { errorFields, log } from "@/lib/log";
import { eventEmailRecipients } from "@/lib/couple/reminder-heads-up";

// The automatic menu numbers wait while a guest's "yes" is still under "Да се
// провери": those people are on no list yet, so the kitchen would get too few.

export const AUTO_SEND_HELD_ACTION = "menu_auto_send_held";
export const AUTO_SEND_HELD_TITLE = "Бројките за салата чекаат на вас";
export const AUTO_SEND_HELD_DETAIL =
  "Автоматското праќање е запрено додека има потврдени одговори во „Да се провери“. Решете ги во Гости, па бројките ќе се пратат сами, најдоцна следниот ден, или пратете ги веднаш.";

// Longer than the 15-day window, so one hold is told once; a date moved later is told again.
const TOLD_FOR_DAYS = 20;

/**
 * A read-only or blocked venue's couple cannot resolve answers or send the
 * numbers, so for them nothing is held.
 */
export function holdApplies(restriction: string | null | undefined): boolean {
  return restriction !== "read_only" && restriction !== "blocked";
}

/** Waiting answers that say "yes": only these change how many people are coming. */
export async function countWaitingConfirmed(eventId: string): Promise<number> {
  const { count, error } = await createServiceRoleClient()
    .from("event_rsvp_answers")
    .select("id", { count: "exact", head: true })
    .eq("event_id", eventId)
    .eq("review_state", "pending")
    .eq("status", "confirmed");
  if (error) throw error;
  return count ?? 0;
}

export function autoSendHeldMessage({ coupleNames, waiting, link }: { coupleNames: string; waiting: number; link: string }): { subject: string; text: string } {
  return {
    subject: `Проверете ги одговорите пред да се пратат бројките: ${coupleNames}`,
    text: [
      `${waiting === 1 ? "1 потврден одговор чека" : `${waiting} потврдени одговори чекаат`} проверка, па бројките за салата сè уште не се испратени.`,
      "",
      `Решете ги тука: ${link}`,
      "Потоа бројките ќе се пратат сами, најдоцна следниот ден, или можете да ги пратите веднаш.",
    ].join("\n"),
  };
}

/**
 * Emails the couple and the organizers once per hold that the automatic send
 * is waiting. The audit row is the "already told" mark (no venue id, so the
 * venue does not see it); it is written only after an email got through, so a
 * failed or unconfigured send is tried again on the next run. Never throws.
 */
export async function notifyAutoSendHeld(eventId: string, waiting: number, origin: string): Promise<void> {
  if (!emailConfigured()) return;
  try {
    const client = createServiceRoleClient();
    const { count, error } = await client
      .from("audit_log")
      .select("id", { count: "exact", head: true })
      .eq("event_id", eventId)
      .eq("action", AUTO_SEND_HELD_ACTION)
      .gte("occurred_at", new Date(Date.now() - TOLD_FOR_DAYS * 86_400_000).toISOString());
    if (error) throw error;
    if (count) return;
    const { data: event, error: eventError } = await client.from("events").select("couple_names").eq("id", eventId).single();
    if (eventError) throw eventError;
    const message = autoSendHeldMessage({ coupleNames: event.couple_names, waiting, link: `${origin}/couple/guests` });
    let delivered = 0;
    for (const to of await eventEmailRecipients(client, eventId)) {
      try {
        await sendEmail({ to, ...message });
        delivered++;
      } catch (err) {
        log("error", "menu_auto_hold_email_failed", { event_id: eventId, ...errorFields(err) });
      }
    }
    if (delivered > 0) await recordAudit({ action: AUTO_SEND_HELD_ACTION, actorType: "system", eventId, details: { waiting } });
  } catch (err) {
    log("error", "menu_auto_hold_email_failed", { event_id: eventId, ...errorFields(err) });
  }
}
