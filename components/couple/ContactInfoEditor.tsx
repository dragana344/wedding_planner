"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/venue/shell/Icon";

export function ContactInfoEditor({
  contactEmail,
  contactEmail2,
  contactPhone,
  contactUpdatedAt = null,
}: {
  contactEmail: string | null;
  contactEmail2: string | null;
  contactPhone: string | null;
  /** The version of the details when the page loaded (0225): a save over a newer one is refused. */
  contactUpdatedAt?: string | null;
}) {
  const versionRef = useRef<string | null>(contactUpdatedAt);
  const [conflict, setConflict] = useState<{ email: string | null; email2: string | null; phone: string | null; updated_at: string | null } | null>(null);
  const [email, setEmail] = useState(contactEmail ?? "");
  const [email2, setEmail2] = useState(contactEmail2 ?? "");
  const [phone, setPhone] = useState(contactPhone ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    void save();
  }

  /** "Задржи го моето": what is typed is saved on top of their version. */
  function keepMine() {
    if (!conflict) return;
    versionRef.current = conflict.updated_at;
    setConflict(null);
    void save();
  }

  /** "Земи ја нивната": what is typed is dropped, their details are shown. */
  function takeTheirs() {
    if (!conflict) return;
    versionRef.current = conflict.updated_at;
    setEmail(conflict.email ?? "");
    setEmail2(conflict.email2 ?? "");
    setPhone(conflict.phone ?? "");
    setConflict(null);
  }

  async function save() {
    setError(null);
    setSaved(false);
    setIsSaving(true);
    try {
      const response = await fetch("/api/couple/contact-info", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contact_email: email.trim() || null,
          contact_email_2: email2.trim() || null,
          contact_phone: phone.trim() || null,
          ...(versionRef.current ? { updated_at: versionRef.current } : {}),
        }),
      });
      if (response.status === 409) {
        const { current } = await response.json();
        setConflict({
          email: current?.contact_email ?? null,
          email2: current?.contact_email_2 ?? null,
          phone: current?.contact_phone ?? null,
          updated_at: current?.updated_at ?? null,
        });
        return;
      }
      if (!response.ok) throw new Error("Не успеа зачувувањето на контакт информациите.");
      const result = await response.json().catch(() => null);
      if (result?.updated_at) versionRef.current = result.updated_at;
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа зачувувањето на контакт информациите.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="panel couple-card" style={{ padding: 16 }}>
      <p className="panel-t" style={{ marginBottom: 12 }}>
        <Icon name="call" size="sm" /> Контакт информации
      </p>
      <div className="ev-form-grid" style={{ marginBottom: 12 }}>
        <div className="ev-field">
          <label className="lab-s" htmlFor="contact-email">Е-пошта за контакт</label>
          <input id="contact-email" type="email" className="fld" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="contact-email-2">Втора е-пошта за контакт</label>
          <input id="contact-email-2" type="email" className="fld" value={email2} onChange={(e) => setEmail2(e.target.value)} />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="contact-phone">Телефон за контакт</label>
          <input id="contact-phone" className="fld" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
      </div>
      {error ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", marginBottom: 8 }}>{error}</p> : null}
      {conflict ? (
        <div role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", marginBottom: 8 }}>
          <p style={{ margin: "0 0 8px" }}>
            Некој друг го измени ова во меѓувреме. Сега е:{" "}
            <b>{[conflict.email, conflict.email2, conflict.phone].filter(Boolean).join(", ") || "нема контакт информации"}</b>. Вашите измени не се
            зачувани и ништо не е препишано.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" onClick={keepMine} className="btn btn-gold">
              Задржи го моето
            </button>
            <button type="button" onClick={takeTheirs} className="btn btn-ghost">
              Земи ја нивната
            </button>
          </div>
        </div>
      ) : null}
      <button type="submit" disabled={isSaving} className="btn btn-gold">
        {isSaving ? "Се зачувува..." : "Зачувај"}
      </button>
      {saved ? <span style={{ marginLeft: 10, color: "var(--ok)", fontSize: "var(--fs-md)" }}>Зачувано</span> : null}
    </form>
  );
}
