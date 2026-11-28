// Decision 6: a staff member on the shared venue login names themselves
// ("Вашето име") for every action they do without a manager login. The
// browser sends it in a header (URI-encoded: header values must be Latin-1,
// names are mostly Cyrillic); the server stores it as the audit row's
// staff_name (0188). No "server-only": the form validates with it too.

export const STAFF_NAME_HEADER = "x-venue-staff-name";
export const STAFF_NAME_MAX = 40;
export const STAFF_NAME_REQUIRED_ERROR = "Внесете го вашето име.";

/** Trimmed, inner spaces collapsed; null when blank or longer than 40 characters. */
export function normalizeStaffName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name || name.length > STAFF_NAME_MAX) return null;
  return name;
}

export function encodeStaffName(name: string): string {
  return encodeURIComponent(name);
}

/** The staff name a request carries, or null (missing, malformed or invalid). */
export function readStaffName(request: Request): string | null {
  const raw = request.headers.get(STAFF_NAME_HEADER);
  if (!raw) return null;
  try {
    return normalizeStaffName(decodeURIComponent(raw));
  } catch {
    return null;
  }
}
