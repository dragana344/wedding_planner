"use client";

import { useEffect, useState } from "react";
import type { Guest, GuestSeat } from "@/lib/couple/guests";
import { tableName } from "@/lib/seating/types";
import { ATTENDANCE_LABELS, MANUAL_GUEST_BADGE, SIDE_LABELS, STATUS_LABELS, GROUP_LABEL } from "@/lib/couple/guest-labels";
import { sentText } from "@/components/couple/guests/InviteSend";
import { isGuestDone } from "@/lib/couple/guest-menus";
import { StaleSaveError, jsonOrThrow } from "@/lib/couple/client-utils";
import { overInvited, overInvitedLabel } from "@/lib/couple/rsvp-answer-view";
import { DOT } from "@/lib/dot";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { AnswerHistory, AttendanceEditor, CoupleAnswerForm, InvitedEditor } from "@/components/couple/guests/GuestAnswers";
import { GuestWindow, useFormInPlace } from "@/components/couple/guests/GuestWindow";

/** Mirrors lib/media/greetings `Greeting` (a server-only module). */
interface GuestGreeting {
  id: string;
  message: string;
  videoUrl: string | null;
}

function seatText(seat: GuestSeat): string {
  return [
    seat.table_label ? tableName(seat.table_label) : null,
    seat.seat_number !== null ? `столче ${seat.seat_number}` : null,
    seat.room_name,
  ]
    .filter(Boolean)
    .join(DOT);
}

function menuText(guest: Guest, menus: { id: string; name: string }[]): string {
  if (guest.rsvp_status !== "confirmed") return "-";
  if (!isGuestDone(guest, menus.map((m) => m.id))) return "Нема избрано мени";
  const parts = menus.filter((m) => (guest.menu_counts[m.id] ?? 0) > 0).map((m) => `${m.name} ${guest.menu_counts[m.id]}`);
  if ((guest.no_meal_count ?? 0) > 0) parts.push(`Деца без оброк ${guest.no_meal_count}`);
  return parts.join(DOT);
}

/** Edits how a confirmed guest's party splits across the event's menus. */
function MenuCountsEditor({
  guest,
  menus,
  onSaved,
}: {
  guest: Guest;
  menus: { id: string; name: string }[];
  onSaved?: (guest: Guest) => void;
}) {
  const initial = () => Object.fromEntries(menus.map((m) => [m.id, String(guest.menu_counts[m.id] ?? 0)]));
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [noMealInput, setNoMealInput] = useState(String(guest.no_meal_count ?? 0));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const noMeal = guest.children_count > 0 ? Math.max(0, Math.floor(Number(noMealInput) || 0)) : 0;
  const total = menus.reduce((sum, m) => sum + (Number(values[m.id]) || 0), 0) + noMeal;

  async function save() {
    setError(null);
    setSaving(true);
    try {
      const counts: Record<string, number> = {};
      for (const m of menus) {
        const n = Number(values[m.id]) || 0;
        if (n > 0) counts[m.id] = n;
      }
      const saved = (await jsonOrThrow(
        await fetch(`/api/couple/guests/${guest.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "menus", counts, no_meal_count: noMeal }),
        }),
      )) as Guest;
      onSaved?.(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа зачувувањето на менито.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="gw-menus">
      <h3 className="gw-h">Мени по лице</h3>
      <div className="gw-menus-list">
        {menus.map((m) => (
          <label key={m.id} className="gw-row">
            <span>{m.name}</span>
            <input
              type="number"
              min={0}
              max={guest.party_size}
              inputMode="numeric"
              aria-label={m.name}
              className="fld"
              style={{ width: 90 }}
              value={values[m.id] ?? "0"}
              onChange={(e) => setValues((prev) => ({ ...prev, [m.id]: e.target.value }))}
            />
          </label>
        ))}
        {guest.children_count > 0 ? (
          <label className="gw-row">
            <span>Деца без оброк</span>
            <input
              type="number"
              min={0}
              max={100}
              inputMode="numeric"
              aria-label="Деца без оброк"
              className="fld"
              style={{ width: 90 }}
              value={noMealInput}
              onChange={(e) => setNoMealInput(e.target.value)}
            />
          </label>
        ) : null}
      </div>
      <p style={{ margin: "8px 0", fontSize: "var(--fs-md)", color: total === guest.party_size ? "var(--muted)" : "var(--bad)" }}>
        {`Избрано ${total} од ${guest.party_size} лица`}
      </p>
      {error ? (
        <p role="alert" style={{ margin: "0 0 8px", fontSize: "var(--fs-md)", color: "var(--bad)" }}>
          {error}
        </p>
      ) : null}
      <button type="button" className="btn btn-ghost" disabled={saving} onClick={save}>
        {saving ? "Се зачувува..." : "Зачувај мени"}
      </button>
    </div>
  );
}

/** The whole plain edit: the guest as loaded (with its version), with what this editor changes. */
async function saveGuest(guest: Guest, changes: Partial<Pick<Guest, "full_name" | "phone" | "email" | "notes" | "group_name">>): Promise<Guest> {
  return (await jsonOrThrow(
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
        group_name: guest.group_name ?? "",
        // Sent unchanged: it tells the API this edit moves no menu numbers.
        attendance: guest.attendance ?? "all_day",
        invited_party_size: guest.invited_party_size ?? null,
        ...changes,
        ...(guest.updated_at ? { updated_at: guest.updated_at } : {}),
      }),
    }),
  )) as Guest;
}

const STALE_GUEST_ERROR = "Некој друг веќе го смени гостинот. Проверете и зачувајте повторно.";

const errorStyle: React.CSSProperties = { margin: "6px 0 0", fontSize: "var(--fs-md)", color: "var(--bad)" };

/** "Измени податоци": name, phone, email and notes. A stale save hands up the fresh guest, shows it and keeps what was typed. */
function DetailsEditor({ guest, onSaved }: { guest: Guest; onSaved: (guest: Guest) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last save was refused: `guest` is by now the other person's version. */
  const [refused, setRefused] = useState(false);
  const { formRef, buttonRef } = useFormInPlace(open);

  function start() {
    setName(guest.full_name);
    setPhone(guest.phone ?? "");
    setEmail(guest.email ?? "");
    setNotes(guest.notes ?? "");
    setError(null);
    setRefused(false);
    setOpen(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Внесете име и презиме.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await saveGuest(guest, {
        full_name: name.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        notes: notes.trim() || null,
      });
      setOpen(false);
      onSaved(saved);
    } catch (err) {
      if (err instanceof StaleSaveError) onSaved(err.current as Guest);
      setRefused(err instanceof StaleSaveError);
      setError(err instanceof StaleSaveError ? STALE_GUEST_ERROR : err instanceof Error ? err.message : "Не успеа зачувувањето.");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button ref={buttonRef} type="button" className="btn btn-ghost" onClick={start}>
        Измени податоци
      </button>
    );
  }
  return (
    <form ref={formRef} tabIndex={-1} onSubmit={save} noValidate aria-label="Измени податоци" className="gw-form">
      <h3 className="gw-h">Измени податоци</h3>
      <label className="cg-field">
        <span className="lab-s">Име и презиме</span>
        <input className="fld" value={name} maxLength={300} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="cg-field">
        <span className="lab-s">Телефон</span>
        <input className="fld" type="tel" value={phone} maxLength={50} onChange={(e) => setPhone(e.target.value)} />
      </label>
      <label className="cg-field">
        <span className="lab-s">Email</span>
        <input className="fld" type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="cg-field">
        <span className="lab-s">Белешки</span>
        <textarea className="fld" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {error ? (
        <p role="alert" style={{ ...errorStyle, margin: 0 }}>
          {error}
        </p>
      ) : null}
      {refused ? (
        <p role="status" className="change-box" style={{ margin: 0, fontSize: "var(--fs-md)" }}>
          Сега е запишано: <b>{[guest.full_name, guest.phone, guest.email, guest.notes].filter(Boolean).join(DOT)}</b>. Вашиот текст остана во формата.
        </p>
      ) : null}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="submit" className="btn btn-gold" disabled={saving}>
          {saving ? "Се зачувува..." : "Зачувај податоци"}
        </button>
        <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => setOpen(false)}>
          Откажи
        </button>
      </div>
    </form>
  );
}

/** Edits the guest's free-text group / family (empty clears it); a stale save hands up the fresh guest. */
function GroupEditor({ guest, onSaved }: { guest: Guest; onSaved: (guest: Guest) => void }) {
  const current = guest.group_name ?? "";
  /** null until something is typed: the field then follows the guest. */
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? current;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveGuest(guest, { group_name: value.trim() });
      setTyped(null);
      onSaved(saved);
    } catch (err) {
      if (err instanceof StaleSaveError) onSaved(err.current as Guest);
      setError(err instanceof StaleSaveError ? STALE_GUEST_ERROR : err instanceof Error ? err.message : "Не успеа зачувувањето.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="gw-wide">
      <label className="gw-field">
        <span>{GROUP_LABEL}</span>
        <span className="gw-save">
          <input
            aria-label={GROUP_LABEL}
            className="fld"
            maxLength={60}
            placeholder="-"
            value={value}
            onChange={(e) => setTyped(e.target.value)}
          />
          {value.trim() !== current ? (
            <button type="button" className="btn btn-ghost" aria-label="Зачувај група" disabled={saving} onClick={() => void save()}>
              {saving ? "Се зачувува..." : "Зачувај"}
            </button>
          ) : null}
        </span>
      </label>
      {error ? (
        <p role="alert" style={errorStyle}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Of the three columns a fact takes on a wide window: an address does not break, a note is not a tall thin column. */
function factWidth(value: string): string | undefined {
  return value.length > 60 ? "gw-3" : value.length > 24 ? "gw-2" : undefined;
}

/** A7: everything about one guest, opened from the list. */
export function GuestDetail({
  guest,
  showSide,
  onSend,
  personalLinks = true,
  greetingsEnabled = false,
  menus = [],
  onMenusSaved,
  onClose,
}: {
  guest: Guest;
  showSide: boolean;
  /** Opens "Прати покана" in place of this window; absent when the package has no `personal_invite_links`. */
  onSend?: () => void;
  /** No personal links in the package: "Присуство" is not offered (it would do nothing). */
  personalLinks?: boolean;
  /** The package includes `guest_greetings` (Session 4's greetings). */
  greetingsEnabled?: boolean;
  /** The event's menus (id, name); counts are edited here only when there are 2 or more. */
  menus?: { id: string; name: string }[];
  /** The guest changed here (menus, invited number, an answer the couple typed in). */
  onMenusSaved?: (guest: Guest) => void;
  onClose: () => void;
}) {
  const readOnly = useReadOnly();
  const [seat, setSeat] = useState<GuestSeat | null | undefined>(undefined);
  const [greetings, setGreetings] = useState<GuestGreeting[] | undefined>(undefined);

  useEffect(() => {
    if (!greetingsEnabled) return;
    let live = true;
    fetch(`/api/couple/guests/${guest.id}/greetings`)
      .then((res) => (res.ok ? res.json() : { greetings: [] }))
      .then((data) => live && setGreetings(data.greetings ?? []))
      .catch(() => live && setGreetings([]));
    return () => {
      live = false;
    };
  }, [guest.id, greetingsEnabled]);

  useEffect(() => {
    let live = true;
    fetch(`/api/couple/guests/${guest.id}/seat`)
      .then((res) => (res.ok ? res.json() : { seat: null }))
      .then((data) => live && setSeat(data.seat ?? null))
      .catch(() => live && setSeat(null));
    return () => {
      live = false;
    };
  }, [guest.id]);

  const over = overInvited(guest.rsvp_status, guest.party_size, guest.invited_party_size);
  const rows: [string, string][] = [
    ["Статус", STATUS_LABELS[guest.rsvp_status] ?? guest.rsvp_status],
    [
      "Лица",
      (guest.children_count > 0
        ? `${guest.party_size} (од кои ${guest.children_count} деца${(guest.no_meal_count ?? 0) > 0 ? `, ${guest.no_meal_count} без оброк` : ""})`
        : String(guest.party_size)) +
        (over > 0 ? ` · ${overInvitedLabel(over)}` : ""),
    ],
    ...((guest.household_names ?? []).length > 0 ? ([["Со", guest.household_names!.join(", ")]] as [string, string][]) : []),
    ...(menus.length > 1 ? ([["Мени", menuText(guest, menus)]] as [string, string][]) : []),
    ["Алергии", guest.allergies ?? "-"],
    ["Коментар", guest.rsvp_comment ?? "-"],
    ["Маса", seat === undefined ? "…" : seat ? seatText(seat) : "Сè уште нема маса"],
    ["Телефон", guest.phone ?? "-"],
    ["Email", guest.email ?? "-"],
    ...(showSide ? ([["Страна", guest.side ? SIDE_LABELS[guest.side] : "-"]] as [string, string][]) : []),
    ...(guest.group_name ? ([["Група", guest.group_name]] as [string, string][]) : []),
    ["Покана", sentText(guest)],
    ...(personalLinks && guest.attendance === "restaurant_only" ? ([["Присуство", ATTENDANCE_LABELS.restaurant_only]] as [string, string][]) : []),
    ["Белешки", guest.notes ?? "-"],
  ];

  return (
    <GuestWindow title={guest.full_name} size="m" onClose={onClose}>
      {guest.added_manually ? (
        <p className="gw-badge">
          <span className="cg-manual">{MANUAL_GUEST_BADGE}</span>
        </p>
      ) : null}
      <dl className="gw-facts">
        {rows.map(([label, value]) => (
          <div key={label} className={factWidth(value)}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {readOnly ? null : (
        <>
          <div className="gw-acts">
            <DetailsEditor key={`det-${guest.id}`} guest={guest} onSaved={(g) => onMenusSaved?.(g)} />
            <CoupleAnswerForm key={`ans-${guest.id}`} guest={guest} menus={menus} onSaved={(g) => onMenusSaved?.(g)} />
            {onSend ? (
              <button type="button" className="btn btn-ghost" onClick={onSend}>
                Прати покана
              </button>
            ) : null}
          </div>
          {onSend ? null : <p className="gw-hint">Праќањето покани не е вклучено во вашиот пакет.</p>}
          {menus.length > 1 && guest.rsvp_status === "confirmed" ? (
            <MenuCountsEditor key={`${guest.id}-${guest.party_size}-${guest.no_meal_count ?? 0}-${JSON.stringify(guest.menu_counts)}`} guest={guest} menus={menus} onSaved={onMenusSaved} />
          ) : null}
          <div className="gw-fields">
            {/* Keyed by the guest only: a refused save brings the fresh guest in, and its message has to stay. */}
            <AttendanceEditor personalLinks={personalLinks} key={`att-${guest.id}`} guest={guest} onSaved={(g) => onMenusSaved?.(g)} />
            <InvitedEditor key={`inv-${guest.id}-${guest.invited_party_size ?? ""}`} guest={guest} onSaved={(g) => onMenusSaved?.(g)} />
            <GroupEditor key={`grp-${guest.id}`} guest={guest} onSaved={(g) => onMenusSaved?.(g)} />
          </div>
        </>
      )}
      <div className="gw-more">
        <AnswerHistory key={`hist-${guest.id}-${guest.rsvp_status}-${guest.party_size}-${JSON.stringify(guest.menu_counts)}`} guestId={guest.id} menus={menus} />
        {greetingsEnabled ? (
          <div>
            <h3 className="gw-h">Честитка</h3>
            {greetings === undefined ? (
              <p className="gw-hint">…</p>
            ) : greetings.length === 0 ? (
              <p className="gw-hint">Сè уште нема честитка</p>
            ) : (
              greetings.map((g) => (
                <div key={g.id} className="gw-greeting">
                  <p>{g.message}</p>
                  {g.videoUrl ? (
                    <a href={g.videoUrl} target="_blank" rel="noopener noreferrer">
                      Видео честитка
                    </a>
                  ) : null}
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
    </GuestWindow>
  );
}
