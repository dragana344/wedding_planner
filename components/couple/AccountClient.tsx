"use client";

import { useState } from "react";
import type { GuestSide } from "@/lib/couple/guests";
import { jsonOrThrow } from "@/lib/couple/client-utils";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR, PASSWORD_LENGTH_HINT } from "@/lib/security/password";
import { SprigIcon } from "@/components/seating/couple-icons";
import "@/components/seating/couple-seating.css";

const SIDE_LABELS: Record<GuestSide, string> = { bride: "страна на невестата", groom: "страна на младоженецот" };

const PASSWORD_MISMATCH_ERROR = "Новите лозинки не се исти.";
const PASSWORD_CHANGED_NOTICE = "Лозинката е сменета. Другите уреди се одјавени.";

/**
 * Group D 4b: the "Сметка" page. Shows the login's username and changes its
 * password; the other devices on the same login are signed out, this one
 * stays. A co-organizer (A12) changes their own password here — the couple's
 * main login is a separate one and is not touched.
 */
export function AccountClient({ username, organizerSide }: { username: string; organizerSide: GuestSide | null }) {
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
      <header className="cs-head">
        <SprigIcon className="cs-head-sprig" />
        <div className="cs-head-text">
          <p className="cs-eyebrow">Вашата најава</p>
          <h2 className="cs-title">Сметка</h2>
        </div>
      </header>

      <section className="cs-card" style={{ maxWidth: 460, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <div className="lab-s">Корисничко име</div>
          <strong style={{ fontSize: 16, overflowWrap: "anywhere" }}>{username}</strong>
          {organizerSide ? (
            <div style={{ fontSize: 13, color: "var(--cs-muted)" }}>Ко-организатор — {SIDE_LABELS[organizerSide]}</div>
          ) : null}
        </div>

        <form onSubmit={save} noValidate style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h3 className="panel-t" style={{ margin: 0 }}>
            Смени лозинка
          </h3>
          <div>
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
            <p id="account-new-password-hint" style={{ margin: "5px 0 0", fontSize: 12.5, color: "var(--cs-muted)" }}>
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
            <p role="alert" className="cs-error" style={{ margin: 0 }}>
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="cs-note" style={{ margin: 0 }}>
              {notice}
            </p>
          ) : null}
          <div>
            <button type="submit" className="cs-btn cs-btn-primary" disabled={busy || !current || !next || !repeat}>
              {busy ? "Се зачувува..." : "Смени лозинка"}
            </button>
          </div>
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--cs-muted)" }}>
            По промената, другите уреди најавени со оваа најава ќе бидат одјавени.
          </p>
        </form>
      </section>
    </div>
  );
}
