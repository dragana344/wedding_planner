"use client";

import { useEffect, useState } from "react";
import type { EventOrganizer } from "@/lib/couple/organizers";
import { jsonOrThrow } from "@/lib/couple/client-utils";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useOrigin } from "@/components/couple/guests/InviteSend";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_HINT } from "@/lib/security/password";

const MAX_ORGANIZERS = 2;

export interface OwnOrganizer {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  party?: Party;
}

type Party = "bride" | "groom" | null;
const PARTY_LABELS = { bride: "Невеста", groom: "Младоженец" } as const;

/** Roles still free for a wedding organizer: the other organizers' one is taken. */
function PartySelect({ id, value, onChange, takenBy }: { id: string; value: string; onChange: (v: string) => void; takenBy: Party[] }) {
  return (
    <div>
      <label className="lab-s" htmlFor={id}>
        Улога
      </label>
      <select id={id} className="fld" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Без ознака</option>
        {(["bride", "groom"] as const)
          .filter((p) => !takenBy.includes(p) || p === value)
          .map((p) => (
            <option key={p} value={p}>
              {PARTY_LABELS[p]}
            </option>
          ))}
      </select>
    </div>
  );
}

/** 12 characters without look-alikes, from the browser's CSPRNG. */
function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

const hintStyle = { margin: "5px 0 0", fontSize: "var(--fs-sm)", color: "var(--cs-muted)" } as const;

/**
 * 0217: the couple's two equal organizers, each with their own login. Shown to
 * the shared login and to a full organizer only. Removing an organizer or
 * resetting their password is the venue's job, so there are no such buttons.
 * `me` (a full organizer) also gets "Мои податоци" for their own details.
 */
export function OrganizersPanel({ initial, me, eventType }: { initial: EventOrganizer[]; me?: OwnOrganizer; eventType?: string }) {
  const isWedding = eventType === "wedding";
  // After the event no one new is added; "Мои податоци" stays, the API takes it.
  const readOnly = useReadOnly();
  const origin = useOrigin();
  const [rows, setRows] = useState(initial);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [party, setParty] = useState("");
  const [username, setUsername] = useState("");
  // Filled in after mount: a random value in the first render breaks hydration.
  const [password, setPassword] = useState("");
  useEffect(() => {
    setPassword((current) => current || generatePassword());
  }, []);
  const [shown, setShown] = useState<{ username: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [myName, setMyName] = useState(me?.fullName ?? "");
  const [myEmail, setMyEmail] = useState(me?.email ?? "");
  const [myPhone, setMyPhone] = useState(me?.phone ?? "");
  const [myParty, setMyParty] = useState<string>(me?.party ?? initial.find((r) => r.id === me?.id)?.party ?? "");
  const [myBusy, setMyBusy] = useState(false);
  const [myError, setMyError] = useState<string | null>(null);
  const [myNotice, setMyNotice] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const created: EventOrganizer = await jsonOrThrow(
        await fetch("/api/couple/organizers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ full_name: fullName, email, phone, party, username, password }),
        }),
      );
      setRows((prev) => [...prev, created]);
      setShown({ username: created.username, password });
      setFullName("");
      setEmail("");
      setPhone("");
      setParty("");
      setUsername("");
      setPassword(generatePassword());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа додавањето на организаторот.");
    } finally {
      setBusy(false);
    }
  }

  async function saveMine(e: React.FormEvent) {
    e.preventDefault();
    setMyNotice(null);
    setMyError(null);
    setMyBusy(true);
    try {
      const saved: EventOrganizer = await jsonOrThrow(
        await fetch("/api/couple/organizers/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ full_name: myName, email: myEmail, phone: myPhone, party: myParty }),
        }),
      );
      if (saved && saved.id) setRows((prev) => prev.map((r) => (r.id === saved.id ? { ...r, ...saved } : r)));
      setMyNotice("Податоците се зачувани.");
    } catch (err) {
      setMyError(err instanceof Error ? err.message : "Не успеа зачувувањето на податоците.");
    } finally {
      setMyBusy(false);
    }
  }

  return (
    <>
    <section id="organizers" className="cs-card set-row">
      <div className="set-head">
        <h3 className="panel-t">Организатори</h3>
        <p className="set-note">
          Може да има еден или двајца организатори. Ако се двајца, имаат исти права врз целиот настан. Секој се најавува со своја најава, а промените се бележат под името на тој што ги направил.
        </p>
      </div>
      <div className="set-body set-stack">
      {rows.length > 0 ? (
      <div className="org-list">
      {rows.map((row) => (
        <div key={row.id} data-testid="organizer-row">
          <strong style={{ overflowWrap: "anywhere" }}>{row.full_name}</strong>
          {row.party ? <span style={{ fontSize: "var(--fs-sm)", color: "var(--cs-muted)" }}> ({PARTY_LABELS[row.party]})</span> : null}
          <div style={{ fontSize: "var(--fs-sm)", color: "var(--cs-muted)", overflowWrap: "anywhere" }}>Корисничко име: {row.username}</div>
          {row.email ? <div style={{ fontSize: "var(--fs-sm)", color: "var(--cs-muted)", overflowWrap: "anywhere" }}>{row.email}</div> : null}
          {row.phone ? <div style={{ fontSize: "var(--fs-sm)", color: "var(--cs-muted)" }}>{row.phone}</div> : null}
        </div>
      ))}
      </div>
      ) : readOnly ? (
        <p className="set-note" style={{ margin: 0 }}>Нема додадени организатори.</p>
      ) : null}

      {shown ? (
        <div role="status" className="cs-note" style={{ margin: 0 }}>
          Зачувајте ја лозинката и пренесете ја на организаторот, не се прикажува повторно.
          <br />
          Најава: {origin}/couple/login · Корисничко име: <strong>{shown.username}</strong> · Лозинка: <strong>{shown.password}</strong>
        </div>
      ) : null}

      {!readOnly && rows.length < MAX_ORGANIZERS ? (
        <form onSubmit={add} className="set-fields">
          <h4 className="panel-t is-wide" style={{ margin: 0, fontSize: "var(--fs-md)" }}>
            Додади организатор
          </h4>
          <div>
            <label className="lab-s" htmlFor="org-full-name">
              Име и презиме
            </label>
            <input id="org-full-name" className="fld" value={fullName} onChange={(e) => setFullName(e.target.value)} required autoComplete="off" />
          </div>
          <div>
            <label className="lab-s" htmlFor="org-email">
              Е-пошта
            </label>
            <input id="org-email" className="fld" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="off" />
          </div>
          <div>
            <label className="lab-s" htmlFor="org-phone">
              Телефон (по желба)
            </label>
            <input id="org-phone" className="fld" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
          </div>
          {isWedding ? <PartySelect id="org-party" value={party} onChange={setParty} takenBy={rows.map((r) => r.party)} /> : null}
          <div>
            <label className="lab-s" htmlFor="org-username">
              Корисничко име
            </label>
            <input id="org-username" className="fld" value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="off" />
          </div>
          <div>
            <label className="lab-s" htmlFor="org-password">
              Лозинка
            </label>
            <input
              id="org-password"
              className="fld"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={MIN_PASSWORD_LENGTH}
              aria-describedby="org-password-hint"
              required
              autoComplete="off"
            />
            <p id="org-password-hint" style={hintStyle}>
              {PASSWORD_LENGTH_HINT}
            </p>
          </div>
          {error ? (
            <p role="alert" className="cs-error is-wide" style={{ margin: 0 }}>
              {error}
            </p>
          ) : null}
          <div className="is-wide">
            <button type="submit" className="cs-btn cs-btn-primary" disabled={busy}>
              {busy ? "Се додава..." : "Додади организатор"}
            </button>
          </div>
        </form>
      ) : null}

      </div>
    </section>
      {me ? (
      <section className="cs-card set-row">
        <div className="set-head">
          <h3 className="panel-t">Мои податоци</h3>
          <p className="set-note">Вашето име, контакт и улога.</p>
        </div>
        <form onSubmit={saveMine} className="set-body set-fields">
          <div>
            <label className="lab-s" htmlFor="my-full-name">
              Име и презиме
            </label>
            <input id="my-full-name" className="fld" value={myName} onChange={(e) => setMyName(e.target.value)} required />
          </div>
          <div>
            <label className="lab-s" htmlFor="my-email">
              Е-пошта
            </label>
            <input id="my-email" className="fld" type="email" value={myEmail} onChange={(e) => setMyEmail(e.target.value)} required />
          </div>
          <div>
            <label className="lab-s" htmlFor="my-phone">
              Телефон
            </label>
            <input id="my-phone" className="fld" type="tel" value={myPhone} onChange={(e) => setMyPhone(e.target.value)} />
          </div>
          {isWedding ? <PartySelect id="my-party" value={myParty} onChange={setMyParty} takenBy={rows.filter((r) => r.id !== me.id).map((r) => r.party)} /> : null}
          {myError ? (
            <p role="alert" className="cs-error is-wide" style={{ margin: 0 }}>
              {myError}
            </p>
          ) : null}
          {myNotice ? (
            <p role="status" className="cs-note is-wide" style={{ margin: 0 }}>
              {myNotice}
            </p>
          ) : null}
          <div className="is-wide">
            <button type="submit" className="cs-btn cs-btn-primary" disabled={myBusy}>
              {myBusy ? "Се зачувува..." : "Зачувај ги податоците"}
            </button>
          </div>
        </form>
      </section>
      ) : null}
    </>
  );
}
