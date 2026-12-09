// Pure display helpers for the admin's venue tools (inspect view, storage
// panel, tickets panel, admins page). Safe for client components.

const MB = 1024 ** 2;
const GB = 1024 ** 3;

/** "2026-12-01" (or an ISO instant's date part) → "01.12.2026". */
export function dmy(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : iso;
}

/** "13,2 GB", "850 MB", "< 1 MB", "0 MB" — Macedonian decimal comma. */
export function formatStorage(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  if (bytes >= GB) return `${String(Math.round((bytes / GB) * 10) / 10).replace(".", ",")} GB`;
  if (bytes < MB) return "< 1 MB";
  return `${Math.round(bytes / MB)} MB`;
}

/** "петар@gmail.com" → "gmail.com": what an audit row may keep of an address. */
export function emailDomain(email: string | null | undefined): string | null {
  const at = email?.lastIndexOf("@") ?? -1;
  return email && at >= 0 ? email.slice(at + 1).toLowerCase() : null;
}
