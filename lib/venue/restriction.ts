// The venue restriction levels the platform admin sets (group E, decision 4;
// migration 0205). Client-safe: the admin picker, the venue banner and the
// write gate (lib/venue/restriction-gate.ts) share these.

export const RESTRICTION_LEVELS = ["none", "warning", "read_only", "blocked"] as const;
export type RestrictionLevel = (typeof RESTRICTION_LEVELS)[number];

export const RESTRICTION_LABELS: Record<RestrictionLevel, string> = {
  none: "Без ограничување",
  warning: "Предупредување",
  read_only: "Само за читање",
  blocked: "Блокирано",
};

/** The warning banner when the admin gave no reason of their own. */
export const DEFAULT_WARNING_MESSAGE = "Плаќањето доцни — контактирајте нè.";

/** Every venue change refused while the venue is read-only (API and banner). */
export const VENUE_READ_ONLY_MESSAGE = "Сметката е само за читање — контактирајте нè.";

/** Where the admin home's "Ограничи" links land on the admin venue page. */
export const RESTRICTION_ANCHOR = "ogranicuvanje";

export function isRestrictionLevel(value: unknown): value is RestrictionLevel {
  return typeof value === "string" && (RESTRICTION_LEVELS as readonly string[]).includes(value);
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * /api/venue writes a read-only venue keeps: support tickets, the data
 * export, erasing an event's personal data on request (a legal right; the
 * account deletion stays refused), a couple's new password (so a couple who
 * lost it can still sign in), the manager sign-in/out and the account's own
 * password and terms (without them staff could be stuck at a screen),
 * "seen" markers (reading), the space check (a read sent as POST) and the
 * public landing forms. A route can also let one body through
 * (HandlerOptions.readOnlyAllowed, e.g. seating's view-only "initialize").
 */
const READ_ONLY_ALLOWED = [
  /^\/api\/venue\/support(\/|$)/,
  /^\/api\/venue\/privacy\/(export|erase-event)$/,
  /^\/api\/venue\/events\/[^/]+\/regenerate-password$/,
  // An organizer's lost password / removal: the same account access as the couple's new password above.
  /^\/api\/venue\/events\/[^/]+\/organizers(\/[^/]+)?$/,
  /^\/api\/venue\/managers\/(elevate|deauthorize|change-password)$/,
  /^\/api\/venue\/managers\/password-reset-notice\/dismiss$/,
  /^\/api\/venue\/(first-login|terms|space-check|contact|demo)$/,
  /^\/api\/venue\/events\/[^/]+\/(changes|menu-numbers)\/seen$/,
];

/** Whether a request is a venue change that a read-only venue must be refused. */
export function isGatedVenueWrite(pathname: string, method: string): boolean {
  if (!WRITE_METHODS.has(method.toUpperCase())) return false;
  if (!pathname.startsWith("/api/venue/")) return false;
  return !READ_ONLY_ALLOWED.some((re) => re.test(pathname));
}
