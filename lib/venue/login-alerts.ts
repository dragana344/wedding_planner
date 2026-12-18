import "server-only";
import { after } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { emailConfigured, sendEmail } from "@/lib/email";
import { errorFields, log } from "@/lib/log";

// Emails the venue's owner when the venue's sign-in password or email has
// changed. The rows come from a trigger on auth.users (0237), so a change made
// straight against Auth with the shared login's session is reported too.
// Sent from the panel's next page load and, as a fallback, the daily cron.

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const BATCH = 20;

type AlertRow = { id: string; venue_id: string; user_id: string; kind: "password" | "email"; previous_email: string | null; changed_at: string };

function alertText(kind: AlertRow["kind"], venueName: string, changedAt: string): { subject: string; text: string } {
  const when = new Intl.DateTimeFormat("mk-MK", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Skopje" }).format(new Date(changedAt));
  const what = kind === "password" ? "Лозинката за најава" : "Е-поштата за најава";
  return {
    subject: kind === "password" ? "Променета лозинка за најава на Каде си?" : "Променета е-пошта за најава на Каде си?",
    text: [
      "Здраво,",
      "",
      `${what} на локалот „${venueName}“ е променета на ${when}.`,
      "",
      "Ако промената ја направивте вие, не треба да правите ништо.",
      "Ако не сте вие, веднаш поставете нова лозинка преку „Заборавена лозинка?“ на страницата за најава и пишете ни.",
      "",
      "Каде си?",
    ].join("\n"),
  };
}

/** Sends what is waiting (for one venue, or for all from the cron). Never throws: an alert must not break a page. */
export async function sendPendingLoginAlerts(venueId?: string): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  if (!emailConfigured()) return result;
  try {
    const db = createServiceRoleClient();
    let query = db
      .from("venue_login_alerts")
      .select("id, venue_id, user_id, kind, previous_email, changed_at")
      .is("notified_at", null)
      .gte("changed_at", new Date(Date.now() - MAX_AGE_MS).toISOString())
      .order("changed_at")
      .limit(BATCH);
    if (venueId) query = query.eq("venue_id", venueId);
    const { data: rows, error } = await query.returns<AlertRow[]>();
    if (error) throw error;

    for (const row of rows ?? []) {
      // Claimed first, so two page loads at once don't send it twice.
      const { data: claimed, error: claimError } = await db
        .from("venue_login_alerts")
        .update({ notified_at: new Date().toISOString() })
        .eq("id", row.id)
        .is("notified_at", null)
        .select("id");
      if (claimError) throw claimError;
      if (!claimed?.length) continue;
      try {
        const [{ data: venue, error: venueError }, { data: user, error: userError }] = await Promise.all([
          db.from("venues").select("name, contact_email").eq("id", row.venue_id).maybeSingle<{ name: string; contact_email: string | null }>(),
          db.auth.admin.getUserById(row.user_id),
        ]);
        if (venueError) throw venueError;
        if (userError) throw userError;
        // A changed email goes to the old address: the new one may be the intruder's.
        const login = row.kind === "email" ? row.previous_email : user.user?.email;
        const recipients = new Set([login, venue?.contact_email].filter((v): v is string => Boolean(v)).map((v) => v.trim().toLowerCase()));
        const message = alertText(row.kind, venue?.name ?? "", row.changed_at);
        // One delivered address is enough: a bad contact email must not resend to the good one on every page load.
        const sent = await Promise.allSettled([...recipients].map((to) => sendEmail({ to, ...message })));
        const failure = sent.find((r) => r.status === "rejected");
        if (failure && !sent.some((r) => r.status === "fulfilled")) throw failure.reason;
        const { error: clearError } = await db.from("venue_login_alerts").update({ previous_email: null }).eq("id", row.id);
        if (clearError) throw clearError;
        result.sent += 1;
      } catch (err) {
        result.failed += 1;
        log("error", "login_alert_failed", { venue_id: row.venue_id, ...errorFields(err) });
        await db.from("venue_login_alerts").update({ notified_at: null }).eq("id", row.id);
      }
    }
  } catch (err) {
    result.failed += 1;
    log("error", "login_alerts_failed", { venue_id: venueId, ...errorFields(err) });
  }
  return result;
}

/** The same for one venue, once the response is out: the page never waits for the mail. */
export function sendLoginAlertsAfterResponse(venueId: string): void {
  after(() => sendPendingLoginAlerts(venueId));
}
