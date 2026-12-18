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
 * An entry without `methods` allows every write to that path.
 */
const READ_ONLY_ALLOWED: { path: RegExp; methods?: readonly string[] }[] = [
  { path: /^\/api\/venue\/support(\/|$)/ },
  { path: /^\/api\/venue\/privacy\/(export|erase-event)$/, methods: ["POST"] },
  { path: /^\/api\/venue\/events\/[^/]+\/regenerate-password$/, methods: ["POST"] },
  // An organizer's lost password / removal: the same account access as the
  // couple's new password above. Never a new organizer (POST /organizers) and
  // never the shared login's switch (/organizers/shared-login).
  { path: /^\/api\/venue\/events\/[^/]+\/organizers\/(?!shared-login$)[^/]+$/, methods: ["PATCH", "DELETE"] },
  { path: /^\/api\/venue\/managers\/(elevate|deauthorize|change-password)$/, methods: ["POST"] },
  { path: /^\/api\/venue\/managers\/password-reset-notice\/dismiss$/, methods: ["POST"] },
  { path: /^\/api\/venue\/(first-login|terms|space-check|contact|demo)$/, methods: ["POST"] },
  { path: /^\/api\/venue\/events\/[^/]+\/(changes|menu-numbers)\/seen$/, methods: ["POST"] },
];

/** Whether a request is a venue change that a read-only venue must be refused. */
export function isGatedVenueWrite(pathname: string, method: string): boolean {
  const verb = method.toUpperCase();
  if (!WRITE_METHODS.has(verb)) return false;
  if (!pathname.startsWith("/api/venue/")) return false;
  return !READ_ONLY_ALLOWED.some(({ path, methods }) => path.test(pathname) && (!methods || methods.includes(verb)));
}
