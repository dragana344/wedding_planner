"use client";

import { useState } from "react";
import { checkLogoFile, LOGO_TYPE_ERROR } from "@/lib/venue/venue-profile";
import { removeLogo, saveVenueProfile, uploadLogo } from "@/lib/venue/settings-client";
import { errorMessage } from "@/lib/venue/user-error";
import { FilePicker } from "@/components/shared/FilePicker";

/** Settings → venue profile (B10): address, phone, e-mail, website (0215, the last three shown to the couple on "Благодарност") and the logo used on printed plans and invitations. */
export function VenueProfileForm({
  managerToken = null,
  address: initialAddress,
  phone: initialPhone,
  contactEmail: initialEmail = null,
  website: initialWebsite = null,
  logoUrl: initialLogoUrl,
}: {
  /** The owner's elevation token; the server refuses anyone else (spec D4). */
  managerToken?: string | null;
  address: string | null;
  phone: string | null;
  contactEmail?: string | null;
  website?: string | null;
  logoUrl: string | null;
}) {
  const [address, setAddress] = useState(initialAddress ?? "");
  const [phone, setPhone] = useState(initialPhone ?? "");
  const [contactEmail, setContactEmail] = useState(initialEmail ?? "");
  const [website, setWebsite] = useState(initialWebsite ?? "");
  const [logoUrl, setLogoUrl] = useState(initialLogoUrl);
  const [status, setStatus] = useState<string | null>(null);
  const [logoStatus, setLogoStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    setSaving(true);
    try {
      await saveVenueProfile({ address, phone, contactEmail, website }, managerToken);
      setStatus("Зачувано.");
    } catch (err) {
      setStatus(errorMessage(err, "Не успеа зачувувањето. Обидете се повторно."));
    } finally {
      setSaving(false);
    }
  }

  async function pickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setLogoStatus(null);
    setUploading(true);
    try {
      await checkLogoFile(file);
      setLogoUrl(await uploadLogo(file, managerToken));
    } catch (err) {
      setLogoStatus(errorMessage(err, LOGO_TYPE_ERROR));
    } finally {
      setUploading(false);
    }
  }

  async function dropLogo() {
    setLogoStatus(null);
    try {
      await removeLogo(managerToken);
      setLogoUrl(null);
    } catch (err) {
      setLogoStatus(errorMessage(err, "Не успеа отстранувањето на логото."));
    }
  }

  return (
    <form onSubmit={save} className="ev-form" noValidate>
      <div className="ev-form-grid">
        <div className="ev-field ev-field-wide">
          <label className="lab-s" htmlFor="venue-address">
            Адреса
          </label>
          <input id="venue-address" className="fld" maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="venue-phone">
            Телефон
          </label>
          <input id="venue-phone" className="fld" type="tel" maxLength={50} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="venue-email">
            Контакт е-пошта
          </label>
          <input id="venue-email" className="fld" type="email" maxLength={254} value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="venue-website">
            Веб-адреса
          </label>
          <input
            id="venue-website"
            className="fld"
            type="url"
            inputMode="url"
            placeholder="https://"
            maxLength={300}
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="venue-logo">
            Лого
          </label>
          <FilePicker id="venue-logo" buttonLabel={uploading ? "Се прикачува..." : "Избери лого"} showName={false} accept="image/png,image/jpeg,image/webp" onChange={pickLogo} disabled={uploading} />
          <p className="ev-hint">PNG, JPG или WEBP, до 5 MB. Се печати на планот на салата и на поканите.</p>
        </div>
      </div>
      {logoUrl ? (
        <div className="s3-logo-preview">
          {/* eslint-disable-next-line @next/next/no-img-element -- public storage URL, shown as uploaded */}
          <img src={logoUrl} alt="Лого на локалот" />
          <button type="button" className="btn btn-ghost" onClick={dropLogo}>
            Отстрани лого
          </button>
        </div>
      ) : null}
      {logoStatus ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>{logoStatus}</p> : null}
      <p className="ev-hint" style={{ margin: 0 }}>
        Адресата, телефонот, е-поштата и веб-адресата ги гледа парот на последниот екран „Благодарност“. Празно поле не се прикажува.
      </p>
      <button className="btn btn-gold" type="submit" disabled={saving}>
        {saving ? "Се зачувува..." : "Зачувај профил"}
      </button>
      {status ? <p className="ev-hint">{status}</p> : null}
    </form>
  );
}
