import { createHash } from "node:crypto";

// A fingerprint of what the guests' reminder says, apart from the guest's own
// name and link (0223). A guest's event_guests.reminder_sent_for holds the one
// they were sent; when the current fingerprint differs, their reminder is out
// of date and a new one is sent. Mirrors what reminderMessage() puts in the
// text: the occasion, the couple, the date, the venue and whether the guest is
// asked to choose a menu (two or more on offer).

export interface ReminderContent {
  eventType?: string | null;
  coupleNames: string;
  /** YYYY-MM-DD */
  eventDate: string;
  venueName: string;
  menuCount: number;
}

export function reminderFingerprint(content: ReminderContent): string {
  const occasion = !content.eventType || content.eventType === "wedding" ? "wedding" : "celebration";
  const parts = [occasion, content.coupleNames, content.eventDate, content.venueName, content.menuCount >= 2 ? "menu-choice" : "no-choice"];
  return `v1-${createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24)}`;
}
