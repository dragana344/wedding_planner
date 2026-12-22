import "server-only";
import { createHash } from "crypto";

// Transactional email through Resend's HTTP API (INFRA-006 decision). No SDK:
// one POST. Configured by RESEND_API_KEY and EMAIL_FROM; without them nothing
// is sent and callers carry on (see docs/production/EMAIL.md).

export type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  /**
   * Names this one message ("invitation-<guest>"): sent again under the same
   * name within 24 hours, Resend answers but does not deliver it twice. For
   * runs that may be cut off after an email left and before it was noted.
   */
  onceKey?: string;
};

/** Resend answered, but did not take the message. */
export class EmailRefusedError extends Error {
  constructor(
    readonly status: number,
    /** Resend's name for it: "rate_limit_exceeded", "daily_quota_exceeded", "validation_error", … */
    readonly reason: string,
    /** How long Resend asks to wait, when it says so. */
    readonly retryAfterMs: number | null,
  ) {
    super(`Resend responded ${status}${reason ? ` (${reason})` : ""}`);
    this.name = "EmailRefusedError";
  }
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export async function sendEmail(email: OutgoingEmail): Promise<void> {
  const body = JSON.stringify({
    from: process.env.EMAIL_FROM,
    to: [email.to],
    subject: email.subject,
    text: email.text,
    ...(email.replyTo ? { reply_to: email.replyTo } : {}),
  });
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      // With the content in the key a changed message is a new one, not a conflict (409).
      ...(email.onceKey ? { "Idempotency-Key": `${email.onceKey}-${createHash("sha256").update(body).digest("hex")}` } : {}),
    },
    body,
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    const answer = (await response.json().catch(() => null)) as { name?: unknown } | null;
    const seconds = Number(response.headers.get("retry-after"));
    throw new EmailRefusedError(response.status, typeof answer?.name === "string" ? answer.name : "", seconds > 0 ? seconds * 1000 : null);
  }
}
