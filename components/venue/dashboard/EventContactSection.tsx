"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useState } from "react";
import { ChangeBox } from "./ChangeBox";
import { PrivateLoading, type PrivateDetailsState } from "./EventPrivateLoading";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { internationalPhone, viberChatHref } from "@/lib/couple/invite-share";
import type { EventChange } from "@/lib/changes/types";
import { parseCoupleContacts } from "@/lib/venue/event-contacts";
import { updateEventContactInfoViaApi } from "@/lib/venue/events-client";
import type { EventDetail } from "@/lib/venue/events";
import { errorMessage } from "@/lib/venue/user-error";

/**
 * The couple's contact fieldset of the event window: its own fields, save and
 * error. Always mounted by the host (it renders nothing without a manager
 * login), so what was typed survives the login, the private details or the
 * window's flags changing, exactly as when the state lived in the host.
 */
export function EventContactSection({
  event,
  changes,
  privateDetails,
  onChanged,
  onChangesSeen,
}: {
  event: Pick<EventDetail, "id" | "contact_email" | "contact_email_2" | "contact_phone">;
  /** The couple's changes the venue has not seen, in this section. */
  changes: EventChange[];
  privateDetails: PrivateDetailsState;
  onChanged: () => void;
  onChangesSeen: () => void;
}) {
  const { managerName, token: managerToken } = useManagerElevation();
  const canEdit = Boolean(managerName);
  const readOnly = useReadOnly();
  const [contactEmail, setContactEmail] = useState(event.contact_email ?? "");
  const [contactEmail2, setContactEmail2] = useState(event.contact_email_2 ?? "");
  const [contactPhone, setContactPhone] = useState(event.contact_phone ?? "");
  const [isSavingContact, setIsSavingContact] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);

  async function handleSaveContactInfo(e: React.FormEvent) {
    e.preventDefault();
    setContactError(null);
    // A21: the couple's email and phone stay required.
    const contacts = parseCoupleContacts({ contact_email: contactEmail, contact_phone: contactPhone, contact_email_2: contactEmail2 });
    if (!contacts.ok) {
      setContactError(contacts.error);
      return;
    }
    setIsSavingContact(true);
    try {
      await updateEventContactInfoViaApi(event.id, contacts.data, managerToken);
      onChanged();
    } catch (err) {
      setContactError(
        errorMessage(err, "Не успеа зачувувањето на контактот. Обидете се повторно.")
      );
    } finally {
      setIsSavingContact(false);
    }
  }

  if (!canEdit) return null;
  return (
    <fieldset className={changes.length > 0 ? "ev-fieldset ev-changed" : "ev-fieldset"}>
      <legend className="lab-s">Контакт на парот</legend>
      <ChangeBox eventId={event.id} section="contact" changes={changes} canConfirm={canEdit} token={managerToken} onSeen={onChangesSeen} />
      {!privateDetails.loaded ? (
        <PrivateLoading failed={privateDetails.failed} onRetry={privateDetails.onRetry} />
      ) : (
        <form onSubmit={handleSaveContactInfo}>
          <fieldset disabled={!canEdit || readOnly} style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
          <div className="ev-form-grid">
            <div className="ev-field">
              <label className="lab-s" htmlFor="contact-email">
                Е-пошта на парот <span className="req">*</span>
              </label>
              <input
                id="contact-email"
                className="fld"
                type="email"
                required
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
              />
            </div>
            <div className="ev-field">
              <label className="lab-s" htmlFor="contact-email-2">
                Втора е-пошта (по желба)
              </label>
              <input
                id="contact-email-2"
                className="fld"
                type="email"
                value={contactEmail2}
                onChange={(e) => setContactEmail2(e.target.value)}
              />
            </div>
            <div className="ev-field">
              <label className="lab-s" htmlFor="contact-phone">
                Телефон на парот <span className="req">*</span>
              </label>
              <input
                id="contact-phone"
                className="fld"
                type="tel"
                required
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
              />
            </div>
          </div>
          {internationalPhone(contactPhone) ? (
            <div className="ev-btns">
              <a className="btn btn-ghost" href={`https://wa.me/${internationalPhone(contactPhone)}`} target="_blank" rel="noopener noreferrer">
                WhatsApp
              </a>
              <a className="btn btn-ghost" href={viberChatHref(internationalPhone(contactPhone)!)}>
                Viber
              </a>
            </div>
          ) : null}
          </fieldset>
          {contactError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "0 0 10px" }}>{contactError}</p> : null}
          {!canEdit || readOnly ? null : (
            <button type="submit" className="btn btn-ghost" disabled={isSavingContact}>
              {isSavingContact ? "Се зачувува..." : "Зачувај контакт"}
            </button>
          )}
        </form>
      )}
    </fieldset>
  );
}
