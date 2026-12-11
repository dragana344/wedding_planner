import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { emailConfigured, sendEmail } from "@/lib/email";
import { log } from "@/lib/log";
import { eventHasFeature } from "@/lib/entitlements/server";
import { formatVenueDatePadded, VENUE_TIME_ZONE } from "@/lib/date";

// 0216: 2-3 days before the guests' reminder goes out (A10) the couple is
// emailed once per send time. Doing nothing lets the reminder go out by itself.

function clockTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: VENUE_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

export function headsUpMessage({ coupleNames, sendAt, link }: { coupleNames: string; sendAt: string; link: string }): { subject: string; text: string } {
  return {
    subject: `Потсетникот до гостите се праќа наскоро: ${coupleNames}`,
    text: [
      `Потсетникот до гостите се праќа на ${formatVenueDatePadded(sendAt)} во ${clockTime(sendAt)} (Скопје време).`,
      "",
      "Ако не направите ништо, гостите што рекле „да“ или „можеби“ ќе го добијат сам.",
      `Може да го поместите или исклучите: ${link}`,
    ].join("\n"),
  };
}

/** The couple's contact email plus the full-access organizers' (0217), each address once. */
export async function eventEmailRecipients(client: ReturnType<typeof createServiceRoleClient>, eventId: string): Promise<string[]> {
  const { data: event, error: eventError } = await client.from("events").select("contact_email").eq("id", eventId).single();
  if (eventError) throw eventError;
  const { data: organizers, error } = await client
    .from("event_co_organizers")
    .select("email")
    .eq("event_id", eventId)
    .eq("access", "full")
    .not("email", "is", null);
  if (error) throw error;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [event.contact_email, ...(organizers ?? []).map((o) => o.email)]) {
    const email = raw?.trim();
    if (!email || seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    out.push(email);
  }
  return out;
}

/**
 * Emails the couple (and the full-access organizers) of every event whose reminder goes out within three days.
 * Each send time is claimed first (one email per send_at, even with two cron
 * runs at once). If every email fails the claim is released so the next run
 * retries; with at least one delivered it is kept. With no recipient at all
 * the event is only stamped. Without email
 * configured nothing happens, so the heads-up comes once it is.
 */
export async function runReminderHeadsUps(now: Date, origin: string): Promise<{ eventId: string; emailed: boolean }[]> {
  if (!emailConfigured()) return [];
  const client = createServiceRoleClient();
  const { data: due, error } = await client.rpc("reminder_heads_up_due", { p_now: now.toISOString() });
  if (error) throw error;

  const results: { eventId: string; emailed: boolean }[] = [];
  for (const { event_id: eventId, send_at } of due as { event_id: string; send_at: string }[]) {
    if (!(await eventHasFeature(eventId, "reminders"))) continue;
    const sendAt = new Date(send_at).toISOString();
    const { data: claimed, error: claimError } = await client.rpc("claim_reminder_heads_up", { p_event_id: eventId, p_send_at: sendAt });
    if (claimError) throw claimError;
    if (!claimed) continue;
    try {
      const recipients = await eventEmailRecipients(client, eventId);
      if (recipients.length === 0) {
        results.push({ eventId, emailed: false });
        continue;
      }
      const { data: event, error: eventError } = await client.from("events").select("couple_names").eq("id", eventId).single();
      if (eventError) throw eventError;
      const message = headsUpMessage({ coupleNames: event.couple_names, sendAt, link: `${origin}/couple/guests#reminder` });
      // One email per recipient; the claim is kept if at least one got through.
      let delivered = 0;
      let lastError: unknown = null;
      for (const to of recipients) {
        try {
          await sendEmail({ to, ...message });
          delivered++;
        } catch (err) {
          lastError = err;
          log("error", "reminder_heads_up_email_failed", { event_id: eventId, error: err instanceof Error ? err.message : String(err) });
        }
      }
      if (delivered === 0) throw lastError;
      results.push({ eventId, emailed: true });
    } catch (err) {
      log("error", "reminder_heads_up_email_failed", { event_id: eventId, error: err instanceof Error ? err.message : String(err) });
      // Release the claim so the next run tries again.
      await client.from("event_reminders").update({ heads_up_emailed_for: null }).eq("event_id", eventId).eq("heads_up_emailed_for", sendAt);
      results.push({ eventId, emailed: false });
    }
  }
  return results;
}
