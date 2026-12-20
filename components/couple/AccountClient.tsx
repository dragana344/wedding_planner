"use client";

import { useState } from "react";
import { jsonOrThrow } from "@/lib/couple/client-utils";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR, PASSWORD_LENGTH_HINT } from "@/lib/security/password";
import type { EventOrganizer } from "@/lib/couple/organizers";
import { OrganizersPanel } from "@/components/couple/OrganizersPanel";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import "@/components/seating/couple-seating.css";

const PARTY_NAMES = { bride: "Невеста", groom: "Младоженец" } as const;

const PASSWORD_MISMATCH_ERROR = "Новите лозинки не се исти.";
const PASSWORD_CHANGED_NOTICE = "Лозинката е сменета. Другите уреди се одјавени.";

/**
 * Group D 4b: the "Сметка" page. Shows the login's username and changes its
 * password; the other devices on the same login are signed out, this one
 * stays. An organizer with their own login changes their own password here —
 * the shared login is a separate one and is not touched.
 */
export function AccountClient({
  username,
  access = "main",
  organizerId,
  fullName,
  email,
  phone,
  organizers = [],
  eventType,
}: {
  username: string;
  access?: "main" | "full";
  organizerId?: string;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  organizers?: EventOrganizer[];
  eventType?: string;
}) {
  const ownParty = organizers.find((o) => o.id === organizerId)?.party ?? null;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    if (next.length < MIN_PASSWORD_LENGTH) return setError(PASSWORD_LENGTH_ERROR);
    if (next !== repeat) return setError(PASSWORD_MISMATCH_ERROR);
    setError(null);
    setBusy(true);
    try {
      await jsonOrThrow(
        await fetch("/api/couple/account/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ current_password: current, new_password: next }),
        }),
      );
      setCurrent("");
      setNext("");
      setRepeat("");
      setNotice(PASSWORD_CHANGED_NOTICE);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа промената на лозинката.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cs-page">
      <CoupleHeader title="Сметка" subtitle="Вашата најава" />

      <div className="acc-grid">
      <section className="cs-card set-row">
        <div className="set-head">
          <h3 className="panel-t">Вашата најава</h3>
          <p className="set-note">Со ова корисничко име се најавувате во панелот.</p>
        </div>
        <div className="set-body">
          <div className="lab-s">Корисничко име</div>
          <strong style={{ fontSize: "var(--fs-lg)", overflowWrap: "anywhere" }}>{username}</strong>
          {access === "full" ? (
            <div style={{ fontSize: "var(--fs-sm)", color: "var(--cs-muted)" }}>Организатор: {fullName}{ownParty ? ` (${PARTY_NAMES[ownParty]})` : ""}</div>
          ) : null}
        </div>
      </section>

      <section className="cs-card set-row">
        <div className="set-head">
          <h3 className="panel-t">Смени лозинка</h3>
          <p className="set-note">По промената, другите уреди најавени со оваа најава ќе бидат одјавени.</p>
        </div>
        <form onSubmit={save} noValidate className="set-body set-fields">
          <div className="is-wide">
            <label className="lab-s" htmlFor="account-current-password">
              Тековна лозинка
            </label>
            <input
              id="account-current-password"
              className="fld"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="lab-s" htmlFor="account-new-password">
              Нова лозинка
            </label>
            <input
              id="account-new-password"
              className="fld"
              type="password"
              autoComplete="new-password"
              aria-describedby="account-new-password-hint"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              minLength={MIN_PASSWORD_LENGTH}
              required
            />
            <p id="account-new-password-hint" style={{ margin: "5px 0 0", fontSize: "var(--fs-sm)", color: "var(--cs-muted)" }}>
              {PASSWORD_LENGTH_HINT}
            </p>
          </div>
          <div>
            <label className="lab-s" htmlFor="account-repeat-password">
              Повторете ја новата лозинка
            </label>
            <input
              id="account-repeat-password"
              className="fld"
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              required
            />
          </div>
          {error ? (
            <p role="alert" className="cs-error is-wide" style={{ margin: 0 }}>
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="cs-note is-wide" style={{ margin: 0 }}>
              {notice}
            </p>
          ) : null}
          <div className="is-wide">
            <button type="submit" className="cs-btn cs-btn-primary" disabled={busy || !current || !next || !repeat}>
              {busy ? "Се зачувува..." : "Смени лозинка"}
            </button>
          </div>
        </form>
      </section>

      <OrganizersPanel
        initial={organizers}
        eventType={eventType}
        me={access === "full" && organizerId ? { id: organizerId, fullName: fullName ?? "", email: email ?? "", phone: phone ?? "", party: ownParty } : undefined}
      />
      </div>
    </div>
  );
}
