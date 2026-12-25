"use client";

import { useEffect, useState } from "react";
import type { Guest, InvitationChannel } from "@/lib/couple/guests";
import { CHANNEL_LABELS } from "@/lib/couple/guest-labels";
import { formatVenueDateTime } from "@/lib/date";
import { countOf } from "@/lib/plural";
import { inviteMessage, personalInviteUrl, shareLinks } from "@/lib/couple/invite-share";
import { GuestWindow } from "@/components/couple/guests/GuestWindow";
import { usePaged } from "@/components/venue/dashboard/ShowMore";

/** What a guest's invitation message needs; `slug` is null until the couple makes the invitation. */
export interface ShareContext {
  slug: string | null;
  coupleNames: string;
  eventDate: string;
  venueName: string;
  eventType: string;
  /** Resend is configured, so the app can send the email itself. */
  emailEnabled: boolean;
  /** How many menus the event offers (the reminder asks for a choice at 2+). */
  menuCount?: number;
  /** The answer form is closed, so the reminder no longer asks for an answer. */
  answersClosed?: boolean;
}

/** What came of the last sending, in the couple's words. */
export type SendOutcome = { ok: boolean; text: string };

export interface SendActions {
  /** Shown where the couple pressed: in the open dialog, else on the page. */
  outcome: SendOutcome | null;
  markSent: (guestIds: string[], channel: InvitationChannel) => Promise<void>;
  /** `resend`: also to guests who already have the invitation. */
  emailInvites: (guestIds: string[], resend?: boolean) => Promise<void>;
}

export function SendOutcomeLine({ outcome }: { outcome: SendOutcome | null }) {
  if (!outcome) return null;
  return (
    <p role={outcome.ok ? "status" : "alert"} style={{ color: outcome.ok ? "var(--ok)" : "var(--bad)", fontSize: "var(--fs-md)", margin: "10px 0 0", overflowWrap: "anywhere" }}>
      {outcome.text}
    </p>
  );
}

/** The site origin, known only after mount (SSR has no window). */
export function useOrigin(): string {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return origin;
}

export function guestLink(share: ShareContext, origin: string, guest: Guest): string {
  return personalInviteUrl(origin, share.slug ?? "", guest.invite_token);
}

function guestMessage(share: ShareContext, origin: string, guest: Guest): string {
  return inviteMessage({
    guestName: guest.full_name,
    coupleNames: share.coupleNames,
    eventDate: share.eventDate,
    venueName: share.venueName,
    eventType: share.eventType,
    link: guestLink(share, origin, guest),
  });
}

const NO_INVITATION = "Прво направете покана во „Покана“, па испратете ја.";

/** "Покана" among a guest's facts: when it was sent and how. */
export function sentText(guest: Guest): string {
  if (!guest.invitation_sent_at) return "Не е испратена";
  const sent = `Испратена ${formatVenueDateTime(guest.invitation_sent_at)}`;
  return guest.invitation_channel ? `${sent} преку ${CHANNEL_LABELS[guest.invitation_channel]}` : sent;
}

/** What a press does: the apps only open, the app's own email leaves at once. */
function sendHint(guest: Guest, emailEnabled: boolean): string {
  if (guest.email && !emailEnabled) return "WhatsApp, Viber, SMS и Email се отвораат со готова порака.";
  return `WhatsApp, Viber и SMS се отвораат со готова порака.${guest.email ? " Email се испраќа веднаш." : ""}`;
}

/** `emailInvites`, and whether it is still running: the button waits, so a second click does not start it again. */
function useEmailInvites(actions: SendActions) {
  const [emailing, setEmailing] = useState(false);
  async function email(guestIds: string[], resend?: boolean) {
    setEmailing(true);
    await actions.emailInvites(guestIds, resend);
    setEmailing(false);
  }
  return { emailing, email };
}

/** A9: send one guest their personal invitation by WhatsApp, Viber, SMS, email or a copied link. */
export function GuestSendButtons({ guest, share, actions }: { guest: Guest; share: ShareContext | undefined; actions: SendActions }) {
  const origin = useOrigin();
  const [copied, setCopied] = useState(false);
  const { emailing, email } = useEmailInvites(actions);
  if (!share?.slug) return <p className="gw-hint">{NO_INVITATION}</p>;

  const message = guestMessage(share, origin, guest);
  const links = shareLinks(guest.phone, message);
  const mailto = guest.email
    ? `mailto:${guest.email}?subject=${encodeURIComponent(`Покана: ${share.coupleNames}`)}&body=${encodeURIComponent(message)}`
    : null;

  async function copy() {
    await navigator.clipboard.writeText(guestLink(share!, origin, guest));
    setCopied(true);
    await actions.markSent([guest.id], "link");
  }

  const external = { target: "_blank", rel: "noopener noreferrer", className: "btn btn-ghost" } as const;
  return (
    <div className="gw-send">
      <a href={links.whatsapp} {...external} onClick={() => void actions.markSent([guest.id], "whatsapp")}>
        WhatsApp
      </a>
      <a href={links.viber} {...external} onClick={() => void actions.markSent([guest.id], "viber")}>
        Viber
      </a>
      <a href={links.sms} {...external} onClick={() => void actions.markSent([guest.id], "sms")}>
        SMS
      </a>
      {guest.email && share.emailEnabled ? (
        <button type="button" className="btn btn-ghost" disabled={emailing} onClick={() => void email([guest.id], guest.invitation_sent_at !== null || undefined)}>
          Email
        </button>
      ) : mailto ? (
        <a href={mailto} className="btn btn-ghost" onClick={() => void actions.markSent([guest.id], "email")}>
          Email
        </a>
      ) : null}
      <button type="button" className="btn btn-ghost" onClick={() => void copy()}>
        {copied ? "Копирано ✓" : "Копирај линк"}
      </button>
    </div>
  );
}

/** A9: "Прати покана" of one guest: whom it goes to, whether it was sent, and the ways to send it. */
export function SendWindow({
  guest,
  share,
  actions,
  onClose,
}: {
  guest: Guest;
  share: ShareContext | undefined;
  actions: SendActions;
  onClose: () => void;
}) {
  return (
    <GuestWindow title="Прати покана" sub={guest.full_name} size="s" onClose={onClose}>
      <dl className="gw-facts">
        <div>
          <dt>Телефон</dt>
          <dd>{guest.phone ?? "-"}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{guest.email ?? "-"}</dd>
        </div>
        <div>
          <dt>Покана</dt>
          <dd>{sentText(guest)}</dd>
        </div>
      </dl>
      <GuestSendButtons guest={guest} share={share} actions={actions} />
      {/* The answer takes the hint's place, so the window does not jump under the pointer. */}
      <div className="gw-said">
        {actions.outcome ? <SendOutcomeLine outcome={actions.outcome} /> : share?.slug ? <p className="gw-hint">{sendHint(guest, share.emailEnabled)}</p> : null}
      </div>
    </GuestWindow>
  );
}

/** A9: send to every guest in the current list who has not had the invitation yet. */
export function BulkSendDialog({
  guests,
  share,
  actions,
  onClose,
}: {
  guests: Guest[];
  share: ShareContext | undefined;
  actions: SendActions;
  onClose: () => void;
}) {
  const origin = useOrigin();
  const [copied, setCopied] = useState(false);
  const { emailing, email } = useEmailInvites(actions);
  const unsent = guests.filter((g) => g.invitation_sent_at === null);
  const withEmail = unsent.filter((g) => g.email);
  // A guest leaves the list once sent, so the next ones move up into the ten.
  const { visible, showMore } = usePaged(unsent, "");

  async function copyAll() {
    await navigator.clipboard.writeText(unsent.map((g) => `${g.full_name}: ${guestLink(share!, origin, g)}`).join("\n"));
    setCopied(true);
    await actions.markSent(
      unsent.map((g) => g.id),
      "link",
    );
  }

  if (!share?.slug) {
    return (
      <GuestWindow title="Масовно праќање" size="l" onClose={onClose}>
        <p className="gw-hint">{NO_INVITATION}</p>
      </GuestWindow>
    );
  }
  return (
    <GuestWindow
      title="Масовно праќање"
      sub={`${countOf(unsent.length, "гостин", "гости")} без испратена покана`}
      note={<SendOutcomeLine outcome={actions.outcome} />}
      size="l"
      onClose={onClose}
    >
      {unsent.length > 0 ? (
        <div className="gw-mass">
          <button type="button" className="btn btn-gold" onClick={() => void copyAll()}>
            {copied ? "Копирано ✓" : "Копирај ги сите линкови"}
          </button>
          {share.emailEnabled && withEmail.length > 0 ? (
            <button type="button" className="btn btn-ghost" disabled={emailing} onClick={() => void email(withEmail.map((g) => g.id))}>
              {`Прати email на сите со адреса (${withEmail.length})`}
            </button>
          ) : null}
        </div>
      ) : null}
      <ul className="gw-list">
        {visible.map((g) => (
          <li key={g.id}>
            <b>{g.full_name}</b>
            <GuestSendButtons guest={g} share={share} actions={actions} />
          </li>
        ))}
      </ul>
      {showMore}
    </GuestWindow>
  );
}
