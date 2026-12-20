"use client";

import { internationalPhone, viberChatHref } from "@/lib/couple/invite-share";

/**
 * Viber/WhatsApp quick-contact links for a phone number, the same pattern
 * already used for sending a guest their invitation (InviteSend.tsx). Renders
 * nothing without a phone number usable as an international one.
 */
export function PhoneQuickContact({ phone, compact = false }: { phone: string | null; compact?: boolean }) {
  const intl = internationalPhone(phone);
  if (!intl) return null;
  const className = compact ? "tbl-link" : "btn btn-ghost";
  return (
    <span className={compact ? "pqc pqc-s" : "pqc"}>
      <a href={`https://wa.me/${intl}`} target="_blank" rel="noopener noreferrer" className={className}>
        WhatsApp
      </a>
      <a href={viberChatHref(intl)} className={className}>
        Viber
      </a>
    </span>
  );
}
