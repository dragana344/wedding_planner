"use client";

import { useState } from "react";
import type { Guest, GuestAttendance } from "@/lib/couple/guests";
import { ATTENDANCE_LABELS, ATTENDANCE_NEEDS_LINKS_NOTE, STATUS_LABELS } from "@/lib/couple/guest-labels";
import { StaleSaveError, jsonOrThrow } from "@/lib/couple/client-utils";
import { formatVenueDateTime } from "@/lib/date";
import { SOURCE_LABELS, checkPartyNumbers, describeChanges, type GuestAnswerHistoryItem } from "@/lib/couple/rsvp-answer-view";
import { NO_MEAL_OVER_CHILDREN_ERROR } from "@/lib/couple/guest-menus";
import { DOT } from "@/lib/dot";
import { useFormInPlace } from "@/components/couple/guests/GuestWindow";

// 0179, in the guest detail: the couple's "Поканети лица", typing in an
// answer the guest gave by phone (decision 7), and the guest's answer
// history with what each answer changed (decision 8).

type Menu = { id: string; name: string };
type Answer = "confirmed" | "declined" | "later";

const ANSWERS: { value: Answer; label: string }[] = [
  { value: "confirmed", label: STATUS_LABELS.confirmed },
  { value: "declined", label: STATUS_LABELS.declined },
  { value: "later", label: STATUS_LABELS.later },
];

/** A guest's answer in one line ("Доаѓа · 3 лица, 1 дете · Класично 2, Посно 1"), for the new version shown after a stale save. */
function answerSummary(guest: Guest, menus: Menu[]): string {
  const parts = [STATUS_LABELS[guest.rsvp_status] ?? guest.rsvp_status];
  if (guest.rsvp_status === "confirmed") {
    parts.push(`${guest.party_size} ${guest.party_size === 1 ? "лице" : "лица"}${guest.children_count > 0 ? `, деца: ${guest.children_count}` : ""}`);
    const split = menus.filter((m) => (guest.menu_counts[m.id] ?? 0) > 0).map((m) => `${m.name} ${guest.menu_counts[m.id]}`);
    if (menus.length >= 2 && split.length > 0) parts.push(split.join(", "));
    if ((guest.no_meal_count ?? 0) > 0) parts.push(`без оброк: ${guest.no_meal_count}`);
    if (guest.allergies) parts.push(`алергии: ${guest.allergies}`);
    if ((guest.household_names ?? []).length > 0) parts.push(`со: ${guest.household_names!.join(", ")}`);
  }
  return parts.join(DOT);
}

/** "Поканети лица": how many people the couple invited with this guest (empty = not set). */
export function InvitedEditor({ guest, onSaved }: { guest: Guest; onSaved: (guest: Guest) => void }) {
  const [value, setValue] = useState(guest.invited_party_size ? String(guest.invited_party_size) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = guest.invited_party_size ? String(guest.invited_party_size) : "";

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const n = value.trim() === "" ? null : Math.floor(Number(value));
      const saved = (await jsonOrThrow(
        await fetch(`/api/couple/guests/${guest.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "invited", invited_party_size: n }),
        }),
      )) as Guest;
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа зачувувањето.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <label className="gw-field">
        <span>Поканети лица</span>
        <span className="gw-save">
          <input
            type="number"
            min={1}
            max={100}
            inputMode="numeric"
            aria-label="Поканети лица"
            placeholder="-"
            className="fld"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          {value !== current ? (
            <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => void save()}>
              Зачувај
            </button>
          ) : null}
        </span>
      </label>
      {error ? (
        <p role="alert" style={{ margin: "6px 0 0", fontSize: "var(--fs-md)", color: "var(--bad)" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * D4: which part of the day the guest is invited to. A "Само ресторан" guest's
 * personal invitation shows only the restaurant items. Saved with the plain
 * edit (the guest's other fields go back unchanged, with their version).
 */
export function AttendanceEditor({ guest, onSaved, personalLinks = true }: { guest: Guest; onSaved: (guest: Guest) => void; personalLinks?: boolean }) {
  const current: GuestAttendance = guest.attendance ?? "all_day";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: GuestAttendance) {
    if (next === current) return;
    setSaving(true);
    setError(null);
    try {
      const saved = (await jsonOrThrow(
        await fetch(`/api/couple/guests/${guest.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: guest.full_name,
            phone: guest.phone,
            email: guest.email,
            party_size: guest.party_size,
            notes: guest.notes,
            side: guest.side,
            invited_party_size: guest.invited_party_size ?? null,
            attendance: next,
            ...(guest.updated_at ? { updated_at: guest.updated_at } : {}),
          }),
        }),
      )) as Guest;
      onSaved(saved);
    } catch (err) {
      if (err instanceof StaleSaveError) {
        // Someone else changed the guest: hand the fresh version up and say why the choice went back.
        onSaved(err.current as Guest);
        setError("Некој друг веќе го смени гостинот. Проверете и изберете повторно.");
      } else {
        setError(err instanceof Error ? err.message : "Не успеа зачувувањето.");
      }
    } finally {
      setSaving(false);
    }
  }

  if (!personalLinks) {
    return <p className="gw-hint gw-wide">{ATTENDANCE_NEEDS_LINKS_NOTE}</p>;
  }

  return (
    <div>
      <label className="gw-field">
        <span>Присуство</span>
        <select aria-label="Присуство на гостинот" className="fld" disabled={saving} value={current} onChange={(e) => void save(e.target.value as GuestAttendance)}>
          {(Object.keys(ATTENDANCE_LABELS) as GuestAttendance[]).map((value) => (
            <option key={value} value={value}>
              {ATTENDANCE_LABELS[value]}
            </option>
          ))}
        </select>
      </label>
      {error ? (
        <p role="alert" style={{ margin: "6px 0 0", fontSize: "var(--fs-md)", color: "var(--bad)" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** "Внеси одговор": the guest's own form, filled in by the couple. */
export function CoupleAnswerForm({ guest, menus, onSaved }: { guest: Guest; menus: Menu[]; onSaved: (guest: Guest) => void }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Answer | null>(null);
  const [partySize, setPartySize] = useState("");
  const [children, setChildren] = useState("");
  const [noMealInput, setNoMealInput] = useState("");
  const [menuInputs, setMenuInputs] = useState<Record<string, string>>({});
  const [allergies, setAllergies] = useState("");
  const [comment, setComment] = useState("");
  const [household, setHousehold] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { formRef, buttonRef } = useFormInPlace(open);
  // Group D decision 3: someone else changed the guest while this form was
  // open. The new version is shown here and what was typed stays in the
  // form; saving again goes on top of that new version. It is kept together
  // with the `guest.updated_at` it came against: once the page hands this form
  // a guest that moved on since (a quick toggle, another save), that one is
  // the newest and the remembered version is dropped — sending it would make
  // the next save stale for nothing.
  const [refused, setRefused] = useState<{ current: Guest; against: string | undefined } | null>(null);
  const fresh = refused && refused.against === guest.updated_at ? refused.current : null;
  const chooseMenu = menus.length >= 2;
  const offerNoMeal = menus.length >= 1 && (Number(children) || 0) > 0;
  const noMeal = offerNoMeal ? Math.max(0, Math.floor(Number(noMealInput) || 0)) : 0;
  // 0181: a smaller (or bigger) party than the split on record — ask to fix it here.
  const sizeNow = Math.max(1, Math.floor(Number(partySize) || 1));
  const splitNow = menus.reduce((sum, m) => sum + Math.max(0, Math.floor(Number(menuInputs[m.id]) || 0)), 0) + noMeal;
  const fixHint =
    status === "confirmed" && sizeNow !== guest.party_size && ((chooseMenu && splitNow !== sizeNow) || (Number(children) || 0) > sizeNow)
      ? "Бројот на лица се промени - поправете ги децата и менијата погоре."
      : null;

  /** From what is recorded now: the menus may have been saved in this window since it opened. */
  function start() {
    const from = fresh ?? guest;
    setStatus(null);
    setPartySize(String(from.party_size));
    setChildren(String(from.children_count));
    setNoMealInput(String(from.no_meal_count ?? 0));
    setMenuInputs(Object.fromEntries(menus.map((m) => [m.id, String(from.menu_counts[m.id] ?? 0)])));
    setAllergies(from.allergies ?? "");
    setComment("");
    setHousehold((from.household_names ?? []).join(", "));
    setError(null);
    setOpen(true);
  }

  if (!open) {
    return (
      <button ref={buttonRef} type="button" className="btn btn-ghost" onClick={start}>
        Внеси одговор
      </button>
    );
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!status) {
      setError("Изберете одговор.");
      return;
    }
    const size = Math.max(1, Math.floor(Number(partySize) || 1));
    const kids = Math.max(0, Math.floor(Number(children) || 0));
    const counts: Record<string, number> = {};
    if (status === "confirmed") {
      const numbersError = checkPartyNumbers(size, kids);
      if (numbersError) {
        setError(numbersError);
        return;
      }
      if (noMeal > kids) {
        setError(NO_MEAL_OVER_CHILDREN_ERROR);
        return;
      }
      if (chooseMenu) {
        let total = 0;
        for (const m of menus) {
          const n = Math.max(0, Math.floor(Number(menuInputs[m.id]) || 0));
          total += n;
          if (n > 0) counts[m.id] = n;
        }
        if (total + noMeal !== size) {
          setError(`Изберете мени за сите ${Math.max(0, size - noMeal)} лица.`);
          return;
        }
      }
    }
    setSaving(true);
    setError(null);
    try {
      const names = household
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      const body =
        status === "confirmed"
          ? {
              status,
              party_size: size,
              children_count: kids,
              ...(chooseMenu ? { menu_counts: counts } : {}),
              ...(offerNoMeal ? { no_meal_count: noMeal } : {}),
              allergies: allergies.trim() || null,
              comment: comment.trim() || null,
              household_names: names,
            }
          : { status, comment: comment.trim() || null };
      const loaded = (fresh ?? guest).updated_at;
      const saved = (await jsonOrThrow(
        await fetch(`/api/couple/guests/${guest.id}/answers`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, ...(loaded ? { updated_at: loaded } : {}) }),
        }),
      )) as Guest;
      setOpen(false);
      setRefused(null);
      onSaved(saved);
    } catch (err) {
      if (err instanceof StaleSaveError) setRefused({ current: err.current as Guest, against: guest.updated_at });
      setError(err instanceof Error ? err.message : "Не успеа зачувувањето на одговорот.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form ref={formRef} tabIndex={-1} onSubmit={save} className="gw-form" aria-label="Внеси одговор">
      <h3 className="gw-h">Внеси одговор</h3>
      <div className="seg gold" role="group" aria-label="Одговор">
        {ANSWERS.map((a) => (
          <button key={a.value} type="button" aria-pressed={status === a.value} onClick={() => setStatus(a.value)}>
            {a.label}
          </button>
        ))}
      </div>
      {status === "confirmed" ? (
        <>
          <label className="gw-row">
            <span>Број на лица</span>
            <input type="number" min={1} max={100} inputMode="numeric" className="fld" style={{ width: 90 }} value={partySize} onChange={(e) => setPartySize(e.target.value)} />
          </label>
          <label className="gw-row">
            <span>од кои деца</span>
            <input type="number" min={0} max={100} inputMode="numeric" className="fld" style={{ width: 90 }} value={children} onChange={(e) => setChildren(e.target.value)} />
          </label>
          {offerNoMeal ? (
            <label className="gw-row">
              <span>Деца без оброк</span>
              <input
                type="number"
                min={0}
                max={100}
                inputMode="numeric"
                className="fld"
                style={{ width: 90 }}
                value={noMealInput}
                onChange={(e) => setNoMealInput(e.target.value)}
              />
            </label>
          ) : null}
          {chooseMenu
            ? menus.map((m) => (
                <label key={m.id} className="gw-row">
                  <span>{m.name}</span>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    aria-label={`Мени ${m.name}`}
                    className="fld"
                    style={{ width: 90 }}
                    value={menuInputs[m.id] ?? "0"}
                    onChange={(e) => setMenuInputs((prev) => ({ ...prev, [m.id]: e.target.value }))}
                  />
                </label>
              ))
            : null}
          <input className="fld" aria-label="Алергии" placeholder="Алергии (по желба)" maxLength={300} value={allergies} onChange={(e) => setAllergies(e.target.value)} />
          <input
            className="fld"
            aria-label="Со кого доаѓа"
            placeholder="Со кого доаѓа (имиња, со запирка)"
            value={household}
            onChange={(e) => setHousehold(e.target.value)}
          />
        </>
      ) : null}
      {fixHint ? (
        <p role="status" style={{ margin: 0, fontSize: "var(--fs-md)", color: "var(--bad)" }}>
          {fixHint}
        </p>
      ) : null}
      <input className="fld" aria-label="Коментар" placeholder="Коментар (по желба)" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: "var(--fs-md)", color: "var(--bad)" }}>
          {error}
        </p>
      ) : null}
      {fresh ? (
        <p role="status" className="change-box" style={{ margin: 0, fontSize: "var(--fs-md)" }}>
          Сега е запишано: <b>{answerSummary(fresh, menus)}</b>. Вашиот одговор остана во формата - проверете го и зачувајте повторно.
        </p>
      ) : null}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="submit" className="btn btn-gold" disabled={saving}>
          {saving ? "Се зачувува..." : "Зачувај одговор"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Откажи
        </button>
      </div>
    </form>
  );
}

/** "Историја на одговори": loaded when opened, newest first, each with what it changed. */
export function AnswerHistory({ guestId, menus }: { guestId: string; menus: Menu[] }) {
  const [items, setItems] = useState<GuestAnswerHistoryItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await jsonOrThrow(await fetch(`/api/couple/guests/${guestId}/answers`));
      setItems(data.history as GuestAnswerHistoryItem[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа вчитувањето на историјата.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <h3 className="gw-h">Историја на одговори</h3>
      {items === null ? (
        <button type="button" className="btn btn-ghost" disabled={loading} onClick={() => void load()}>
          {loading ? "Се вчитува…" : "Прикажи"}
        </button>
      ) : items.length === 0 ? (
        <p style={{ margin: 0, fontSize: "var(--fs-md)", color: "var(--muted)" }}>Сè уште нема одговори.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
          {items.map((h) => {
            const changes = describeChanges(h.before, h.after, menus);
            return (
              <li key={h.id} style={{ fontSize: "var(--fs-md)" }}>
                <span style={{ color: "var(--muted)" }}>
                  {formatVenueDateTime(h.createdAt, { time: true })} · {SOURCE_LABELS[h.source]}
                </span>
                <br />
                {h.linked ? "Само поврзано - бројките не се сменети" : changes.length > 0 ? changes.join(DOT) : "Без промена"}
                {h.comment ? <span style={{ color: "var(--muted)" }}>{` · „${h.comment}“`}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
      {error ? (
        <p role="alert" style={{ margin: "6px 0 0", fontSize: "var(--fs-md)", color: "var(--bad)" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
