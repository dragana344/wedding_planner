// Which sessions may set a new password on /reset-password. The venue's login
// is shared by its staff, so being signed in is not enough: the session must
// come from the emailed link, not from the password. Auth says how a session
// was opened in the token's `amr` claim, and it stays the same after a refresh.

const LINK_METHODS = new Set(["otp", "recovery"]);
export const RECOVERY_MAX_AGE_SECONDS = 60 * 60;

/** True for a session opened from an emailed link within the last hour. */
export function isRecoverySession(claims: { amr?: unknown } | null | undefined, nowMs: number = Date.now()): boolean {
  if (!Array.isArray(claims?.amr)) return false;
  const entries = claims.amr.filter((e): e is { method: string; timestamp?: number } => typeof e?.method === "string");
  if (entries.some((e) => e.method === "password")) return false;
  const link = entries.find((e) => LINK_METHODS.has(e.method));
  return typeof link?.timestamp === "number" && nowMs / 1000 - link.timestamp <= RECOVERY_MAX_AGE_SECONDS;
}
