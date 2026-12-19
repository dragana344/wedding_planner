import { internationalPhone, viberChatHref } from "@/lib/couple/invite-share";

// How a visitor reaches us, for every public page. SUPPORT_EMAIL (also used by
// the venue panel's support page) wins when set, so the inbox can change
// without a code change.
export const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL ?? "support@kadesi.mk";

export type ContactLink = { key: "viber" | "whatsapp" | "phone"; label: string; href: string };

/** Viber, WhatsApp and a call to CONTACT_PHONE; nothing while the number is not set. */
export function contactLinks(phone: string | undefined = process.env.CONTACT_PHONE): ContactLink[] {
  const intl = internationalPhone(phone ?? null);
  if (!intl) return [];
  return [
    { key: "viber", label: "Viber", href: viberChatHref(intl) },
    { key: "whatsapp", label: "WhatsApp", href: `https://wa.me/${intl}` },
    { key: "phone", label: `Јави се: ${phone!.trim()}`, href: `tel:+${intl}` },
  ];
}
