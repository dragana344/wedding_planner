"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { attempt } from "@/components/admin/attempt";
import { changeVenueLoginEmail, sendVenueLoginResetLink } from "@/app/admin/(panel)/venues/[id]/login-actions";

// Change the venue's sign-in address (after a confirm step that says what it
// means for the owner), and send the set-password link to it. Email may not
// be set up, so the link's result is reported as it is.
export function VenueLoginEmailForm({ venueId, currentEmail }: { venueId: string; currentEmail: string }) {
  const router = useRouter();
  const [newEmail, setNewEmail] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function change() {
    setPending(true);
    setMessage(null);
    const result = await attempt(() => changeVenueLoginEmail({ venueId, newEmail }));
    setPending(false);
    setConfirming(false);
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    setMessage(`Готово. Локалот сега се најавува со ${result.data.email}.`);
    setNewEmail("");
    router.refresh();
  }

  async function sendLink() {
    setPending(true);
    setMessage(null);
    const result = await attempt(() => sendVenueLoginResetLink({ venueId }));
    setPending(false);
    if (!result.ok) setMessage(result.error);
    else
      setMessage(
        result.data.emailSent
          ? `Линкот за нова лозинка е испратен на ${currentEmail}.`
          : "Е-поштата со линк не беше испратена - можеби испраќањето е-пошта сè уште не е поставено."
      );
  }

  return (
    <div className="panel-b" style={{ display: "grid", gap: 10 }}>
      <p style={{ margin: 0 }}>
        Е-пошта за најава: <b>{currentEmail || "-"}</b>
      </p>
      <form
        className="adm-inline-form"
        style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}
        onSubmit={(e) => {
          e.preventDefault();
          setMessage(null);
          setConfirming(true);
        }}
      >
        <div style={{ flex: "1 1 240px", maxWidth: 320 }}>
          <label className="lab-s" htmlFor={`login-email-${venueId}`}>
            Нова е-пошта за најава
          </label>
          <input
            id={`login-email-${venueId}`}
            className="fld"
            type="email"
            value={newEmail}
            onChange={(e) => {
              setNewEmail(e.target.value);
              setConfirming(false);
            }}
            maxLength={320}
            required
            disabled={pending}
            style={{ width: "100%" }}
          />
        </div>
        <button type="submit" className="btn btn-ghost" disabled={pending || !newEmail.trim() || confirming}>
          Смени е-пошта
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => void sendLink()}>
          Испрати линк за нова лозинка
        </button>
      </form>
      {confirming ? (
        <div role="alertdialog" aria-label="Потврда за промена на е-пошта" className="panel" style={{ padding: 12, display: "grid", gap: 8 }}>
          <p style={{ margin: 0 }}>
            Сопственикот ќе се најавува со новата адреса, а локалот ќе биде одјавен од сите уреди (во рок од 1 час). Од <b>{currentEmail}</b> на{" "}
            <b>{newEmail.trim().toLowerCase()}</b>?
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-gold" disabled={pending} onClick={() => void change()}>
              {pending ? "Се менува..." : "Да, смени"}
            </button>
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setConfirming(false)}>
              Откажи
            </button>
          </div>
        </div>
      ) : null}
      {message ? (
        <p className="muted" role="status" style={{ margin: 0 }}>
          {message}
        </p>
      ) : null}
    </div>
  );
}
