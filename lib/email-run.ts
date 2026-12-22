import "server-only";
import { sendEmail, type EmailRefusedError, type OutgoingEmail } from "@/lib/email";
import { pause } from "@/lib/pause";

// Sending many emails in one run (the guests' reminders, the invitations).
// Resend takes 10 requests a second for the whole account
// (https://resend.com/docs/api-reference/rate-limit); over that it answers 429
// and says how long to wait.

/** How many emails leave at the same time. */
export const EMAIL_GROUP = 5;

/** Half of what Resend takes, so the app's other emails still get through during a run. */
const EMAILS_PER_SECOND = 5;

const BUSY_TRIES = 4;

function refusal(err: unknown): EmailRefusedError | null {
  return err instanceof Error && "reason" in err ? (err as EmailRefusedError) : null;
}

/** `sendEmail`, but when Resend is busy this second it waits as long as Resend asks and tries again. */
export async function sendEmailPatiently(email: OutgoingEmail): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await sendEmail(email);
    } catch (err) {
      const refused = refusal(err);
      if (refused?.reason !== "rate_limit_exceeded" || attempt === BUSY_TRIES) throw err;
      await pause(refused.retryAfterMs ?? 1000);
    }
  }
}

/** The account's emails for the day or the month are used up: nothing more leaves until they reset. */
export function emailQuotaUsedUp(err: unknown): boolean {
  const reason = refusal(err)?.reason;
  return reason === "daily_quota_exceeded" || reason === "monthly_quota_exceeded";
}

/** Holds one run to EMAILS_PER_SECOND: wait for a turn before each group. */
export function emailPace(): (count: number) => Promise<void> {
  let next = 0;
  return async (count) => {
    const wait = next - Date.now();
    if (wait > 0) await pause(wait);
    next = Date.now() + (count * 1000) / EMAILS_PER_SECOND;
  };
}
