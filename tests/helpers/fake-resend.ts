import { vi } from "vitest";

export type DeliveredEmail = { to: string; subject: string; text: string; key: string | null };

type Refusal = { status: number; name: string; retryAfter?: number };

/**
 * Resend's sending endpoint as its documentation describes it: a message sent
 * again under the same Idempotency-Key is answered like the first time but not
 * delivered again, the same key with another body is a 409, and requests over
 * `perSecond` get a 429 with `retry-after`.
 *
 * `refuse(n)` decides the answer to the n-th request (counted from 1);
 * `silentAfterDelivery(n)`: the n-th request delivers but never answers, which
 * is what a function stopped half way looks like from the outside.
 */
export function fakeResend({
  perSecond = Infinity,
  takesMs = 0,
  refuse = () => null,
  silentAfterDelivery = () => false,
}: {
  perSecond?: number;
  /** How long each answer takes. */
  takesMs?: number;
  refuse?: (request: number, to: string) => Refusal | null;
  silentAfterDelivery?: (request: number) => boolean;
} = {}) {
  const delivered: DeliveredEmail[] = [];
  const bodies = new Map<string, string>();
  const requestTimes: number[] = [];

  const fetchStub = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) !== "https://api.resend.com/emails") throw new Error(`Unexpected request to ${String(url)}`);
    const now = Date.now();
    const recent = requestTimes.filter((t) => t > now - 1000).length;
    requestTimes.push(now);
    const n = requestTimes.length;
    const body = String(init!.body);
    const email = JSON.parse(body) as { to: string[]; subject: string; text: string };
    const key = new Headers(init!.headers).get("Idempotency-Key");
    if (takesMs > 0) await new Promise((resolve) => setTimeout(resolve, takesMs));

    const refusal = recent >= perSecond ? { status: 429, name: "rate_limit_exceeded", retryAfter: 1 } : refuse(n, email.to[0]);
    if (refusal) {
      return Response.json(
        { statusCode: refusal.status, name: refusal.name, message: "refused" },
        { status: refusal.status, headers: refusal.retryAfter === undefined ? {} : { "retry-after": String(refusal.retryAfter) } },
      );
    }
    if (key && bodies.has(key)) {
      if (bodies.get(key) !== body) return Response.json({ statusCode: 409, name: "invalid_idempotent_request", message: "different body" }, { status: 409 });
      return Response.json({ id: "same" });
    }
    if (key) bodies.set(key, body);
    delivered.push({ to: email.to[0], subject: email.subject, text: email.text, key });
    if (silentAfterDelivery(n)) return new Promise<Response>(() => {});
    return Response.json({ id: `email-${n}` });
  });

  vi.stubGlobal("fetch", fetchStub);
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Каде Си <noreply@example.mk>");

  return { delivered, requests: () => requestTimes.length, addresses: () => delivered.map((e) => e.to) };
}
