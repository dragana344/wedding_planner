"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useCallback, useEffect, useState } from "react";
import {
  createOrganizerViaApi,
  loadEventOrganizersViaApi,
  removeOrganizerViaApi,
  resetOrganizerPasswordViaApi,
  setSharedLoginRetiredViaApi,
  type EventOrganizerRow,
  type SharedLoginState,
} from "@/lib/venue/events-client";
import { generateRandomPassword } from "@/lib/venue/credentials";
import { errorMessage } from "@/lib/venue/user-error";

// 0217: the couple has up to two organizers with their own logins. Only the
// venue can remove one or reset a password, so neither can lock the other
// out. The audit rows for both actions are written by DB triggers (0217).
// Shown only to an elevated manager (the list holds personal contact data).

const RESET_WARNING = "Овој организатор ќе биде одјавен и ќе мора да се најави со новата лозинка.";
const REMOVE_WARNING = "Организаторот ќе го изгуби пристапот. Ова не може да се врати.";

const RETIRE_WARNING = "Младенците повеќе нема да можат да се најават со заедничката најава. Организаторите остануваат. Да се исклучи?";
const MAX_ORGANIZERS = 2;
const PARTY_LABEL = { bride: "Невеста", groom: "Младоженец" } as const;
const EMPTY_FORM = { full_name: "", email: "", phone: "", username: "", password: "", party: "" as "" | "bride" | "groom" };

export function EventOrganizersPanel({ eventId, managerToken, eventType }: { eventId: string; managerToken: string | null; eventType?: string }) {
  const isWedding = eventType === "wedding";
  const readOnly = useReadOnly();
  const [shared, setShared] = useState<SharedLoginState | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null);
  const [organizers, setOrganizers] = useState<EventOrganizerRow[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<{ id: string; password: string } | null>(null);
  const canEdit = Boolean(managerToken);
  // Not locked by readOnly (a past event): a lost login must stay recoverable, like the shared password button.
  const locked = !canEdit;

  const load = useCallback(async () => {
    try {
      const data = await loadEventOrganizersViaApi(eventId, managerToken);
      setOrganizers(data.organizers);
      setShared(data.shared);
    } catch (err) {
      setError(errorMessage(err, "Организаторите не можеа да се вчитаат."));
    }
  }, [eventId, managerToken]);

  useEffect(() => {
    if (!canEdit) return;
    void load();
  }, [canEdit, load]);

  async function resetPassword(o: EventOrganizerRow) {
    if (!window.confirm(`${RESET_WARNING}\nДа се генерира нова лозинка за ${o.full_name}?`)) return;
    setError(null);
    setBusyId(o.id);
    try {
      const password = generateRandomPassword();
      await resetOrganizerPasswordViaApi(eventId, o.id, password, managerToken);
      setShown({ id: o.id, password });
    } catch (err) {
      setError(errorMessage(err, "Не успеа генерирањето на нова лозинка. Обидете се повторно."));
    } finally {
      setBusyId(null);
    }
  }

  async function remove(o: EventOrganizerRow) {
    if (!window.confirm(`${REMOVE_WARNING}\nДа се отстрани ${o.full_name}?`)) return;
    setError(null);
    setBusyId(o.id);
    try {
      await removeOrganizerViaApi(eventId, o.id, managerToken);
      setShown((s) => (s?.id === o.id ? null : s));
      await load();
    } catch (err) {
      setError(errorMessage(err, "Не успеа отстранувањето. Обидете се повторно."));
    } finally {
      setBusyId(null);
    }
  }

  async function setRetired(retired: boolean) {
    if (retired && !window.confirm(RETIRE_WARNING)) return;
    setError(null);
    setBusyId("shared");
    try {
      await setSharedLoginRetiredViaApi(eventId, retired, managerToken);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Не успеа промената на заедничката најава."));
    } finally {
      setBusyId(null);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusyId("new");
    try {
      const input = {
        full_name: form.full_name,
        email: form.email,
        phone: form.phone || undefined,
        username: form.username,
        password: form.password,
        ...(isWedding ? { party: form.party } : {}),
      };
      await createOrganizerViaApi(eventId, input, managerToken);
      setCreated({ username: form.username.trim(), password: form.password });
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Организаторот не можеше да се додаде."));
    } finally {
      setBusyId(null);
    }
  }

  if (!canEdit) return null;
  const count = organizers?.length ?? 0;
  const field = (key: "full_name" | "email" | "phone" | "username" | "password") => ({
    value: form[key],
    onChange: (ev: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: ev.target.value })),
  });

  return (
    <fieldset className="ev-fieldset">
      <legend className="lab-s">Организатори на младенците</legend>
      {organizers === null ? (
        error ? null : <p className="ev-hint">Се вчитува...</p>
      ) : organizers.length === 0 ? (
        <p className="ev-hint">Младенците сè уште користат една заедничка најава.</p>
      ) : (
        organizers.map((o) => (
          <div key={o.id} style={{ margin: "0 0 12px" }}>
            <p style={{ fontSize: "var(--fs-md)", margin: "0 0 4px" }}>
              <b>{o.full_name}</b>
              {o.party ? ` (${PARTY_LABEL[o.party]})` : ""} · Корисничко име: {o.username}
            </p>
            <p style={{ fontSize: "var(--fs-sm)", margin: "0 0 6px", color: "var(--muted)" }}>
              {o.email ?? "-"} · {o.phone ?? "-"}
            </p>
            {shown?.id === o.id ? (
              <p style={{ fontSize: "var(--fs-md)", fontWeight: 700, color: "var(--gold-lo)", margin: "0 0 6px" }}>
                Нова лозинка (се прикажува само еднаш): {shown.password}
              </p>
            ) : null}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn btn-ghost" disabled={locked || busyId === o.id} onClick={() => resetPassword(o)}>
                Нова лозинка
              </button>
              <button type="button" className="btn btn-ghost" disabled={locked || busyId === o.id} onClick={() => remove(o)}>
                Отстрани
              </button>
            </div>
          </div>
        ))
      )}
      {shared ? (
        <div style={{ margin: "0 0 12px" }}>
          <p style={{ fontSize: "var(--fs-md)", margin: "0 0 6px" }}>
            Заедничка најава: <b>{shared.username}</b> ({shared.retired ? "исклучена" : "активна"})
          </p>
          {readOnly ? null : shared.retired ? (
            <button type="button" className="btn btn-ghost" disabled={busyId === "shared"} onClick={() => setRetired(false)}>
              Вклучи ја пак
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-ghost" disabled={busyId === "shared" || count === 0} onClick={() => setRetired(true)}>
                Исклучи заедничка најава
              </button>
              {count === 0 ? <p className="ev-hint">Прво додадете организатор.</p> : null}
            </>
          )}
        </div>
      ) : null}
      {organizers !== null && !readOnly && count < MAX_ORGANIZERS ? (
        <form onSubmit={add} style={{ display: "grid", gap: 8, margin: "0 0 12px" }}>
          <b style={{ fontSize: "var(--fs-md)" }}>Додади организатор</b>
          <label className="lab-s">
            Име и презиме
            <input className="fld" required maxLength={120} {...field("full_name")} />
          </label>
          <label className="lab-s">
            Е-пошта
            <input className="fld" type="email" required {...field("email")} />
          </label>
          <label className="lab-s">
            Телефон (по желба)
            <input className="fld" type="tel" {...field("phone")} />
          </label>
          {isWedding ? (
            <label className="lab-s">
              Улога
              <select className="fld" value={form.party} onChange={(ev) => setForm((f) => ({ ...f, party: ev.target.value as "" | "bride" | "groom" }))}>
                <option value="">Без ознака</option>
                <option value="bride">Невеста</option>
                <option value="groom">Младоженец</option>
              </select>
            </label>
          ) : null}
          <label className="lab-s">
            Корисничко име
            <input className="fld" required minLength={3} maxLength={60} {...field("username")} />
          </label>
          <label className="lab-s">
            Лозинка
            <span style={{ display: "flex", gap: 8 }}>
              <input className="fld" required minLength={10} {...field("password")} />
              <button type="button" className="btn btn-ghost" onClick={() => setForm((f) => ({ ...f, password: generateRandomPassword() }))}>
                Генерирај
              </button>
            </span>
          </label>
          <div>
            <button type="submit" className="btn btn-ghost" disabled={busyId === "new"}>
              Додади организатор
            </button>
          </div>
        </form>
      ) : null}
      {created ? (
        <p style={{ fontSize: "var(--fs-md)", fontWeight: 700, color: "var(--gold-lo)", margin: "0 0 8px" }}>
          Корисничко име: {created.username}. Лозинката се прикажува само еднаш: {created.password}
        </p>
      ) : null}
      {error ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "0 0 8px" }}>{error}</p> : null}
    </fieldset>
  );
}
