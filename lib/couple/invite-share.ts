// Sending a guest their personal invitation (A9): the message text and the
// WhatsApp / Viber / SMS links that open it ready to send. Pure, so it runs in
// the browser and is unit-tested without a database.

export interface InviteMessageInput {
  guestName: string;
  coupleNames: string;
  /** YYYY-MM-DD */
  eventDate: string;
  venueName: string;
  link: string;
  eventType?: string;
  /** How many menus the event offers; 2+ makes the reminder ask for a choice. */
  menuCount?: number;
}

/** The guest's own invitation link (A1). */
export function personalInviteUrl(origin: string, slug: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/invite/${slug}?g=${token}`;
}

function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}.${month}.${year}`;
}

export function inviteMessage(input: InviteMessageInput): string {
  const occasion = !input.eventType || input.eventType === "wedding" ? "свадбата" : "прославата";
  return (
    `Почитуван/а ${input.guestName},\n` +
    `со радост Ве покануваме на ${occasion} на ${input.coupleNames} на ${formatDate(input.eventDate)} во ${input.venueName}.\n` +
    `Вашата покана и потврда за доаѓање: ${input.link}`
  );
}

/** A10: the reminder sent 15 days before (email, or WhatsApp/Viber for guests without email). */
export function reminderMessage(
  input: Omit<InviteMessageInput, "link"> & {
    /** Null when the event has no invitation to open. */
    link: string | null;
    /** The answer form is closed (past the deadline): the guest is told whom to ask instead. */
    closed?: boolean;
  },
): string {
  const occasion = !input.eventType || input.eventType === "wedding" ? "свадбата" : "прославата";
  return (
    `Почитуван/а ${input.guestName},\n` +
    `Ве потсетуваме на ${occasion} на ${input.coupleNames} на ${formatDate(input.eventDate)} во ${input.venueName}. Ве очекуваме!` +
    (input.closed
      ? "\nРокот за одговор помина. За промени јавете се на младенците."
      : !input.link
        ? ""
        : (input.menuCount ?? 0) >= 2
          ? `\nПотврдете доаѓање и изберете мени: ${input.link}`
          : `\nВашата покана, агенда и потврда за доаѓање: ${input.link}`)
  );
}

/** Opens a Viber chat with a number (its digits as internationalPhone() returns them). */
export function viberChatHref(intl: string): string {
  return `viber://chat?number=%2B${intl}`;
}

/**
 * International digits for wa.me / sms: ("070 123 456" -> "38970123456").
 * A leading 0 is a Macedonian national number; "+" or "00" is already international.
 */
export function internationalPhone(phone: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (trimmed.startsWith("+")) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) digits = `389${digits.slice(1)}`;
  return digits;
}

export interface ShareLinks {
  whatsapp: string;
  viber: string;
  sms: string;
}

/** Links that open each app with the message filled in; without a phone the app asks for the contact. */
export function shareLinks(phone: string | null, message: string): ShareLinks {
  const text = encodeURIComponent(message);
  const number = internationalPhone(phone);
  return {
    whatsapp: `https://wa.me/${number ?? ""}?text=${text}`,
    // Viber has no "send to number" link with text; forward lets the couple pick the chat.
    viber: `viber://forward?text=${text}`,
    sms: `sms:${number ? `+${number}` : ""}?body=${text}`,
  };
}
