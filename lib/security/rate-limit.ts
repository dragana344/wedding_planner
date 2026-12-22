import "server-only";
import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { pseudonymize } from "@/lib/security/pseudonym";

/**
 * Fixed-window rate limiting for public and credential endpoints (SEC-002),
 * counted in Postgres (migration 0037). Subjects (client IP, slug, event id)
 * are hashed before they are stored.
 *
 * `failClosed`: when the limiter itself is unavailable, routes that send
 * email, create accounts or check credentials refuse (503) rather than run
 * unlimited; everything else carries on unlimited (fail open).
 */
export type RateLimitRule = {
  bucket: string;
  limit: number;
  windowSeconds: number;
  failClosed: boolean;
};

export const RATE_LIMITS = {
  coupleLogin: { bucket: "couple-login", limit: 10, windowSeconds: 60, failClosed: true },
  // Group D 4b: the couple's own password change, per event + IP (the login's lockout counts wrong passwords too).
  couplePasswordChange: { bucket: "couple-password-change", limit: 10, windowSeconds: 600, failClosed: true },
  managerElevation: { bucket: "manager-elevation", limit: 10, windowSeconds: 60, failClosed: true },
  // The floor plan's PIN, per venue: short enough to guess without a limit.
  layoutUnlock: { bucket: "layout-unlock", limit: 10, windowSeconds: 600, failClosed: true },
  contactForm: { bucket: "contact-form", limit: 5, windowSeconds: 3600, failClosed: true },
  demoRequest: { bucket: "demo-request", limit: 5, windowSeconds: 3600, failClosed: true },
  // Keyed per invitation + IP. A whole wedding shares the venue's Wi-Fi (one
  // public IP), so these two are sized for a few hundred guests in an hour.
  rsvp: { bucket: "rsvp", limit: 300, windowSeconds: 3600, failClosed: false },
  invitationPhoto: { bucket: "invitation-photo", limit: 20, windowSeconds: 3600, failClosed: false },
  // A16 "Каде седам?": name lookups per IP per invitation.
  seatLookup: { bucket: "seat-lookup", limit: 600, windowSeconds: 3600, failClosed: false },
  // Invitations by email, counted per email and event: the whole list of a very large wedding fits, endless resending does not.
  invitationEmail: { bucket: "invitation-email", limit: 1000, windowSeconds: 86_400, failClosed: true },
  // Настани/Резервации search-as-you-type, per venue + IP (the box waits for a pause in typing).
  venueSearch: { bucket: "venue-search", limit: 120, windowSeconds: 60, failClosed: false },
} satisfies Record<string, RateLimitRule>;

/** Counts one hit for `key` in the current window and returns the window's total. */
export type RateLimitStore = (key: string, windowSeconds: number) => Promise<number>;

export const postgresRateLimitStore: RateLimitStore = async (key, windowSeconds) => {
  const { data, error } = await createServiceRoleClient()
    .rpc("rate_limit_hit", { p_key: key, p_window_seconds: windowSeconds })
    .abortSignal(AbortSignal.timeout(2000));
  if (error) throw error;
  return data as number;
};

export type RateLimitRefusal = { ok: false; status: 429 | 503 };
export type RateLimitResult = { ok: true } | RateLimitRefusal;

export async function checkRateLimit(
  rule: RateLimitRule,
  subject: string,
  store: RateLimitStore = postgresRateLimitStore,
): Promise<RateLimitResult> {
  const key = `${rule.bucket}:${pseudonymize("rate-limit", subject)}`;
  try {
    const hits = await store(key, rule.windowSeconds);
    return hits > rule.limit ? { ok: false, status: 429 } : { ok: true };
  } catch {
    return rule.failClosed ? { ok: false, status: 503 } : { ok: true };
  }
}

/**
 * The caller's IP as the platform proxy reports it. Vercel sets x-real-ip and
 * overwrites x-forwarded-for, so neither can be spoofed by the client there.
 */
export function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export const RATE_LIMITED_MESSAGE = "Премногу обиди. Обидете се повторно подоцна.";
export const LIMITER_UNAVAILABLE_MESSAGE = "Услугата моментално не е достапна. Обидете се повторно за малку.";

/** The `{ error }` response for a refused request, in the routes' usual shape. */
export function rateLimitedResponse(result: RateLimitRefusal): NextResponse {
  return NextResponse.json(
    { error: result.status === 429 ? RATE_LIMITED_MESSAGE : LIMITER_UNAVAILABLE_MESSAGE },
    { status: result.status, headers: result.status === 429 ? { "Retry-After": "60" } : undefined },
  );
}
