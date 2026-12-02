"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Guest, GuestSide, GuestStats, InvitationChannel, RsvpStatus } from "@/lib/couple/guests";
import { STATUS_LABELS } from "@/lib/couple/guest-labels";
import { isGuestDone, menusChangedText } from "@/lib/couple/guest-menus";
import { jsonOrThrow } from "@/lib/couple/client-utils";
import { GuestDetail } from "@/components/couple/guests/GuestDetail";
import { GuestsSummary } from "@/components/couple/guests/GuestsSummary";
import { BulkSendDialog, type SendActions, type ShareContext } from "@/components/couple/guests/InviteSend";
import { formatVenueDateTime } from "@/lib/date";
import { Icon } from "@/components/venue/shell/Icon";
import { AddPanel } from "@/components/shared/AddPanel";
import { AnswersInbox } from "@/components/couple/guests/AnswersInbox";
import { overInvited, overInvitedLabel } from "@/lib/couple/rsvp-answer-view";

const STATUS_OPTIONS = (Object.keys(STATUS_LABELS) as RsvpStatus[]).map((value) => ({ value, label: STATUS_LABELS[value] }));

/** SEC-021: when the public invitation link last changed a guest's answer, in venue time. */
function formatLinkChange(iso: string): string {
  return formatVenueDateTime(iso, { year: false, time: true });
}

const SIDE_OPTIONS: { value: GuestSide; label: string }[] = [
  { value: "bride", label: "Страна на невестата" },
  { value: "groom", label: "Страна на младоженецот" },
];

/** "Класично 3 · Посно 1" for a confirmed guest with 2+ menus, "Нема избрано мени" while unfinished; "" otherwise. */
function menuSummary(guest: Guest, menus: { id: string; name: string }[]): string {
  if (menus.length < 2 || guest.rsvp_status !== "confirmed") return "";
  if (!isGuestDone(guest, menus.map((m) => m.id))) return "Нема избрано мени";
  const parts = menus.filter((m) => (guest.menu_counts[m.id] ?? 0) > 0).map((m) => `${m.name} ${guest.menu_counts[m.id]}`);
  if ((guest.no_meal_count ?? 0) > 0) parts.push(`Деца без оброк ${guest.no_meal_count}`);
  return parts.join(" · ");
}

function matchesMenuFilter(guest: Guest, filter: string, menuIds: string[]): boolean {
  // A choice kept from before a "no" or "later" (0181) is not on any menu's list.
  if (guest.rsvp_status !== "confirmed") return false;
  if (filter === "none") return !isGuestDone(guest, menuIds);
  if (menuIds.length === 1) return true;
  return (guest.menu_counts[filter] ?? 0) > 0;
}

/**
 * The import result (group D decision 5e): how many were added and, by name,
 * who was skipped for already being on the list — the server sends the first
 * 30 names, the rest are "и уште N".
 */
function importResultText(result: { imported: number; skipped: number; skippedNames?: string[] }): string {
  const added = `Додадени: ${result.imported}.`;
  if (result.skipped === 0) return added;
  const names = result.skippedNames ?? [];
  if (names.length === 0) return `${added} Прескокнати (веќе постојат): ${result.skipped}.`;
  const more = result.skipped - names.length;
  return `${added} Прескокнати (веќе постојат): ${names.join(", ")}${more > 0 ? ` и уште ${more}` : ""}.`;
}

type SentFilter = "" | "sent" | "unsent";

const COLUMN_STYLE: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 8, minWidth: 0 };

/** A file's text, via FileReader where `Blob.text()` is missing (older browsers). */
function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

/** Видено for the guests' replies up to the newest one shown (its own component: the router is needed only while something is new). */
function ClearNewButton({ upTo }: { upTo: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [newer, setNewer] = useState(false);

  async function clear() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/couple/changes/seen", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ section: "guest_replies", up_to: upTo }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; newer?: boolean };
      if (!res.ok) throw new Error(data.error ?? "Не успеа означувањето како видено.");
      setNewer(data.newer === true);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не успеа означувањето како видено.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn btn-gold" disabled={busy} onClick={() => void clear()}>
        Означи ги како видени
      </button>
      {newer ? <span role="status" style={{ fontSize: 13.5 }}>Има нови промени — освежете.</span> : null}
      {error ? <span role="alert" style={{ color: "var(--bad)", fontSize: 13.5 }}>{error}</span> : null}
    </>
  );
}

export function GuestsClient({
  initialGuests,
  initialStats,
  eventType,
  share,
  organizerSide = null,
  sendingEnabled = true,
  greetingsEnabled = false,
  newGuestIds = [],
  newestReplyAt = null,
  pendingAnswers = 0,
  deadlineText = null,
  initialMenuFilter = "",
}: {
  initialGuests: Guest[];
  initialStats: GuestStats;
  eventType: string;
  /** For sending invitations (A9); missing or slug-less means no invitation yet. */
  share?: ShareContext;
  /** Set when a co-organizer is signed in (A12): they send only to this side. */
  organizerSide?: GuestSide | null;
  /** The package includes `personal_invite_links` (A9). */
  sendingEnabled?: boolean;
  /** The package includes `guest_greetings`: show each guest's greeting in the details. */
  greetingsEnabled?: boolean;
  /** Guests whose invitation-link reply the couple has not seen yet: they get a "Ново" badge. */
  newGuestIds?: string[];
  /** The newest of those replies' time, unchanged; Видено clears up to it. */
  newestReplyAt?: string | null;
  /** 0179: shared-link answers waiting in "Да се провери". */
  pendingAnswers?: number;
  /** 0180: the venue's deadline for the guests' answers, as a sentence (null once the event is past). */
  deadlineText?: string | null;
  /** 0181: "none" opens the list on the guests who still have to choose a menu (from the home page's warning). */
  initialMenuFilter?: string;
}) {
  const isWedding = eventType === "wedding";

  const [guests, setGuests] = useState(initialGuests);
  const [stats, setStats] = useState(initialStats);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [partySize, setPartySize] = useState("1");
  const [invited, setInvited] = useState("");
  const [view, setView] = useState<"list" | "answers">("list");
  const [pending, setPending] = useState(pendingAnswers);
  const [notes, setNotes] = useState("");
  const [side, setSide] = useState<GuestSide>("bride");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<RsvpStatus | "">("");
  const [menuFilter, setMenuFilter] = useState<string>(initialMenuFilter);
  const [sentFilter, setSentFilter] = useState<SentFilter>("");
  const [onlyNew, setOnlyNew] = useState(false);
  const [sideView, setSideView] = useState<"all" | GuestSide>("all");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const sideListRef = useRef<HTMLDivElement>(null);
  const [openGuestId, setOpenGuestId] = useState<string | null>(null);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const closeDetail = useCallback(() => setOpenGuestId(null), []);
  const [bulkOpen, setBulkOpen] = useState(false);
  const closeBulk = useCallback(() => setBulkOpen(false), []);

  async function reload() {
    const data = await jsonOrThrow(await fetch("/api/couple/guests"));
    setGuests(data.guests);
    setStats(data.stats);
  }

  async function refreshStats() {
    const data = await jsonOrThrow(await fetch("/api/couple/guests"));
    setStats(data.stats);
  }

  const sendActions: SendActions = {
    async markSent(guestIds: string[], channel: InvitationChannel) {
      setError(null);
      try {
        const { guests: updated } = await jsonOrThrow(
          await fetch("/api/couple/guests/sent", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ guest_ids: guestIds, channel }),
          }),
        );
        const byId = new Map((updated as Guest[]).map((g) => [g.id, g]));
        setGuests((prev) => prev.map((g) => byId.get(g.id) ?? g));
        await refreshStats();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не успеа означувањето на поканите.");
      }
    },
    async emailInvites(guestIds: string[]) {
      setError(null);
      setNotice(null);
      try {
        const result = await jsonOrThrow(
          await fetch("/api/couple/guests/email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ guest_ids: guestIds }),
          }),
        );
        await reload();
        setNotice(`Испратени email покани: ${result.sent}. Без email адреса: ${result.skipped}. Неуспешни: ${result.failed}.`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не успеа праќањето на поканите.");
      }
    },
  };

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // Two guests under one name cannot be told apart when they answer the
    // invitation or look up their table, so ask before adding the second.
    const typed = fullName.trim().toLowerCase().replace(/\s+/g, " ");
    if (
      guests.some((g) => g.full_name.trim().toLowerCase().replace(/\s+/g, " ") === typed) &&
      !window.confirm(`На листата веќе има „${fullName.trim()}“. Да се додаде уште еден гостин со исто име? Подобро е да ги разликувате, на пример со татково име.`)
    ) {
      return;
    }
    setIsSubmitting(true);
    try {
      const created = await jsonOrThrow(
        await fetch("/api/couple/guests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: fullName,
            phone: phone || null,
            email: email || null,
            party_size: Number(partySize),
            ...(invited.trim() ? { invited_party_size: Number(invited) } : {}),
            notes: notes || null,
            side: isWedding ? side : null,
          }),
        }),
      );
      setGuests((prev) => [...prev, created]);
      setFullName("");
      setPhone("");
      setEmail("");
      setPartySize("1");
      setInvited("");
      setNotes("");
      await refreshStats();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа додавањето на гостинот.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleStatusChange(guestId: string, status: RsvpStatus) {
    setError(null);
    try {
      const updated = await jsonOrThrow(
        await fetch(`/api/couple/guests/${guestId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "status", rsvp_status: status }),
        }),
      );
      setGuests((prev) => prev.map((g) => (g.id === guestId ? updated : g)));
      await refreshStats();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа ажурирањето на статусот.");
    }
  }

  async function handleSideChange(guestId: string, newSide: GuestSide) {
    setError(null);
    try {
      const updated = await jsonOrThrow(
        await fetch(`/api/couple/guests/${guestId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "side", side: newSide }),
        }),
      );
      setGuests((prev) => prev.map((g) => (g.id === guestId ? updated : g)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа преместувањето на гостинот.");
    }
  }

  async function handleDelete(guestId: string) {
    // The button sits next to the status select; one stray tap must not lose
    // the guest's answer, menu choice and seat.
    const guest = guests.find((g) => g.id === guestId);
    if (!window.confirm(`Да се избрише ${guest ? `„${guest.full_name}“` : "гостинот"}? Се бришат и одговорот, изборот на мени и местото на масата.`)) return;
    setError(null);
    try {
      await jsonOrThrow(await fetch(`/api/couple/guests/${guestId}`, { method: "DELETE" }));
      setGuests((prev) => prev.filter((g) => g.id !== guestId));
      await refreshStats();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа бришењето на гостинот.");
    }
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const result = await jsonOrThrow(
        await fetch("/api/couple/guests/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ csv: await readFileText(file) }),
        }),
      );
      await reload();
      setNotice(importResultText(result));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа увозот на гостите.");
    } finally {
      input.value = "";
    }
  }

  // The event's menus come with the stats (id, name, total), by name.
  const menus = stats.menus;
  const menuIds = useMemo(() => menus.map((m) => m.id), [menus]);

  // 0180: guests who said yes but whose menus no longer add up — e.g. a
  // second menu was added after they answered. Their invitation asks them.
  const needMenuCount = useMemo(
    () => (menuIds.length > 1 ? guests.filter((g) => matchesMenuFilter(g, "none", menuIds)).length : 0),
    [guests, menuIds],
  );

  const newIds = useMemo(() => new Set(newGuestIds), [newGuestIds]);
  const hasNew = newIds.size > 0;

  const visibleGuests = useMemo(() => {
    const q = query.trim().toLowerCase();
    return guests.filter(
      (g) =>
        (!(onlyNew && hasNew) || newIds.has(g.id)) &&
        (!q || g.full_name.toLowerCase().includes(q) || (g.phone ?? "").toLowerCase().includes(q) || (g.email ?? "").toLowerCase().includes(q)) &&
        (!statusFilter || g.rsvp_status === statusFilter) &&
        (!menuFilter || matchesMenuFilter(g, menuFilter, menuIds)) &&
        (!sentFilter || (sentFilter === "sent") === (g.invitation_sent_at !== null)),
    );
  }, [guests, query, statusFilter, menuFilter, sentFilter, menuIds, onlyNew, hasNew, newIds]);

  const openGuest = guests.find((g) => g.id === openGuestId) ?? null;
  const canSend = (g: Guest) => sendingEnabled && (!organizerSide || g.side === organizerSide);
  // A co-organizer moves and deletes only their own side's guests (the API refuses the rest).
  const canManage = (g: Guest) => !organizerSide || g.side === organizerSide;

  function renderGuestRow(guest: Guest) {
    const unsent = guest.invitation_sent_at === null;
    const menuText = menuSummary(guest, menus);
    const actionsOpen = openActionsId === guest.id;
    const over = overInvited(guest.rsvp_status, guest.party_size, guest.invited_party_size);
    return (
      <div key={guest.id} className={`cg-row${actionsOpen ? " is-open" : ""}`} data-unsent={unsent ? "true" : "false"}>
        <div className="cg-main">
          <button type="button" className="cg-name" onClick={() => setOpenGuestId(guest.id)} aria-label={`Детали за ${guest.full_name}`}>
            {guest.full_name}
          </button>
          {newIds.has(guest.id) ? <span className="change-mark">Ново</span> : null}
          {over > 0 ? <span className="cg-over">{overInvitedLabel(over)}</span> : null}
          <p className="cg-meta">
            {guest.party_size} {guest.party_size === 1 ? "гостин" : "гости"}
            {guest.phone ? ` · ${guest.phone}` : ""}
            {menuText ? ` · ${menuText}` : ""}
          </p>
          {(guest.household_names ?? []).length > 0 ? <p className="cg-meta cg-small">Со: {guest.household_names!.join(", ")}</p> : null}
          {unsent ? <p className="cg-unsent">Неиспратена покана</p> : null}
          {guest.notes ? <p className="cg-meta">{guest.notes}</p> : null}
          {guest.rsvp_changed_via_link_at ? (
            <p className="cg-meta cg-small">Одговор преку поканата: {formatLinkChange(guest.rsvp_changed_via_link_at)}</p>
          ) : null}
        </div>
        <span className={`cg-status cg-st-${guest.rsvp_status}`} aria-hidden="true">
          {STATUS_LABELS[guest.rsvp_status] ?? guest.rsvp_status}
        </span>
        <button
          type="button"
          className="cg-more"
          aria-expanded={actionsOpen}
          aria-label={`Акции за ${guest.full_name}`}
          onClick={() => setOpenActionsId(actionsOpen ? null : guest.id)}
        >
          <span aria-hidden="true">⋯</span>
        </button>
        <div className="cg-actions">
          {canSend(guest) ? (
            <button type="button" className="btn btn-ghost" onClick={() => setOpenGuestId(guest.id)} aria-label={`Прати покана на ${guest.full_name}`}>
              Прати
            </button>
          ) : null}
          <select
            aria-label={`Статус за ${guest.full_name}`}
            className="fld cg-select"
            value={guest.rsvp_status}
            onChange={(e) => handleStatusChange(guest.id, e.target.value as RsvpStatus)}
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {isWedding && canManage(guest) ? (
            <button
              type="button"
              onClick={() => handleSideChange(guest.id, guest.side === "bride" ? "groom" : "bride")}
              aria-label={`Премести ${guest.full_name} на другата страна`}
              className="btn btn-ghost"
            >
              Кон {guest.side === "bride" ? "младоженецот" : "невестата"}
            </button>
          ) : null}
          {canManage(guest) ? (
            <button type="button" onClick={() => handleDelete(guest.id)} aria-label={`Избриши ${guest.full_name}`} className="btn btn-ghost cg-del">
              Избриши
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const brideGuests = visibleGuests.filter((g) => g.side === "bride");
  const groomGuests = visibleGuests.filter((g) => g.side === "groom");
  const unassignedGuests = visibleGuests.filter((g) => g.side === null);
  const emptyText = guests.length === 0 ? "Сè уште нема додадено гости." : "Нема гости за овој филтер.";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {organizerSide ? (
        <p className="ev" style={{ margin: 0, fontSize: 14 }}>
          Ко-организатор, страна на {organizerSide === "bride" ? "невестата" : "младоженецот"}: покани праќате само за вашата страна.
        </p>
      ) : null}
      <GuestsSummary stats={stats} canSendNumbers={!organizerSide} />
      {stats.menuRechoose > 0 ? (
        <div role="status" className="change-box">
          <b>{menusChangedText(stats.menuRechoose)}</b>{" "}
          {view === "list" && menuFilter !== "none" ? (
            <button type="button" className="btn btn-ghost" onClick={() => setMenuFilter("none")}>
              Прикажи ги
            </button>
          ) : null}
        </div>
      ) : null}
      {deadlineText ? (
        <p className="ev-hint" style={{ margin: 0 }}>
          {deadlineText}
        </p>
      ) : null}

      <div className="seg gold" role="group" aria-label="Прикажи">
        <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>
          Гости
        </button>
        <button type="button" aria-pressed={view === "answers"} onClick={() => setView("answers")}>
          Одговори
          {pending > 0 ? <span className="change-mark" aria-label={`${pending} за проверка`}>{pending}</span> : null}
        </button>
      </div>
      {pending > 0 && view === "list" ? (
        <button type="button" className="btn btn-gold" style={{ alignSelf: "flex-start" }} onClick={() => setView("answers")}>
          Да се провери ({pending})
        </button>
      ) : null}

      {view === "answers" ? (
        <AnswersInbox
          guests={guests}
          menus={menus}
          onPendingChange={setPending}
          onGuestChanged={(changed) => {
            setGuests((prev) => (prev.some((g) => g.id === changed.id) ? prev.map((g) => (g.id === changed.id ? changed : g)) : [...prev, changed]));
            void refreshStats().catch(() => undefined);
          }}
        />
      ) : (
        <>
        <AddPanel title="Нов гостин" defaultOpen={guests.length === 0}>
          <form onSubmit={handleAdd} className="cg-add">
            <input className="fld cg-span2" aria-label="Име и презиме" placeholder="Име и презиме" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            <input className="fld" aria-label="Телефон (по желба)" placeholder="Телефон (по желба)" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <input
              className="fld"
              type="email"
              aria-label="Email (по желба)"
              placeholder="Email (по желба)"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <label className="cg-field">
              <span className="lab-s">Број на лица</span>
              <input className="fld" type="number" aria-label="Број на лица" min={1} value={partySize} onChange={(e) => setPartySize(e.target.value)} />
            </label>
            <label className="cg-field">
              <span className="lab-s">Поканети лица (по желба)</span>
              <input
                className="fld"
                type="number"
                aria-label="Поканети лица"
                min={1}
                max={100}
                placeholder="—"
                value={invited}
                onChange={(e) => setInvited(e.target.value)}
              />
            </label>
            {isWedding ? (
              <label className="cg-field">
                <span className="lab-s">Страна</span>
                <select aria-label="Страна" className="fld" value={side} onChange={(e) => setSide(e.target.value as GuestSide)}>
                  {SIDE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <input className="fld cg-span2" aria-label="Белешки (по желба)" placeholder="Белешки (по желба)" value={notes} onChange={(e) => setNotes(e.target.value)} />
            {error ? (
              <p role="alert" className="cg-span2" style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>
                {error}
              </p>
            ) : null}
            <button type="submit" disabled={isSubmitting} className="btn btn-gold cg-span2 cg-submit">
              {isSubmitting ? "Се додава..." : "Додади гостин"}
            </button>
          </form>
        </AddPanel>

        <div className="cg-filters">
          <input
            type="search"
            aria-label="Пребарај гости"
            placeholder="Пребарај гости…"
            className="fld cg-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="Филтер по статус" className="fld" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as RsvpStatus | "")}>
            <option value="">Статус</option>
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select aria-label="Филтер по мени" className="fld" value={menuFilter} onChange={(e) => setMenuFilter(e.target.value)}>
            <option value="">Мени</option>
            {menus.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            {menus.length > 1 ? <option value="none">Треба да изберат мени{needMenuCount > 0 ? ` (${needMenuCount})` : ""}</option> : null}
          </select>
          <select aria-label="Филтер по покана" className="fld" value={sentFilter} onChange={(e) => setSentFilter(e.target.value as SentFilter)}>
            <option value="">Покана</option>
            <option value="sent">Испратени</option>
            <option value="unsent">Неиспратени</option>
          </select>
        </div>
        <div className="cg-tools">
          {needMenuCount > 0 && menuFilter !== "none" ? (
            <button type="button" className="btn btn-ghost" onClick={() => setMenuFilter("none")}>
              Треба да изберат мени: {needMenuCount}
            </button>
          ) : null}
          {hasNew ? (
            <label className="cg-only-new">
              <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />
              Само нови
            </label>
          ) : null}
          {/* Also for replies no row shows (e.g. a deleted guest): the nav dot counts them, so they must be clearable. */}
          {newestReplyAt ? <ClearNewButton upTo={newestReplyAt} /> : null}
          {sendingEnabled ? (
            <button type="button" className="btn btn-gold" onClick={() => setBulkOpen(true)}>
              Масовно праќање
            </button>
          ) : null}
          <a href="/api/couple/guests/export" className="btn btn-ghost" download>
            Извези CSV
          </a>
          <a href="/couple/guests/print" className="btn btn-ghost" target="_blank" rel="noopener noreferrer">
            Печати листа
          </a>
          <label className="btn btn-ghost" style={{ cursor: "pointer", position: "relative" }}>
            Увези CSV
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleImport}
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer" }}
            />
          </label>
        </div>
        {notice ? (
          <p role="status" style={{ color: "var(--ok)", fontSize: 13.5, margin: 0, overflowWrap: "anywhere" }}>
            {notice}
          </p>
        ) : null}

        {isWedding ? (
          <>
            <div className="seg gold cg-sides" role="group" aria-label="Прикажи страна">
              {(
                [
                  ["all", "Сите", visibleGuests.length],
                  ["bride", "Невеста", brideGuests.length],
                  ["groom", "Младоженец", groomGuests.length],
                ] as const
              ).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={sideView === value}
                  onClick={() => {
                    setSideView(value);
                    setCollapsed({});
                    // Mid-list (switch pinned), jump back to where the chosen side starts.
                    const list = sideListRef.current;
                    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: "start" });
                  }}
                >
                  {label} <span className="cg-side-n">{count}</span>
                </button>
              ))}
            </div>
            {/* Not the bare `grid` class: panel.css gives `.vp .grid` a 1010px min-width (tables). */}
            <div ref={sideListRef} className={`cg-side-list ${sideView === "all" ? "flex flex-col gap-4 sm:grid sm:grid-cols-2" : "flex flex-col gap-4"}`}>
              {(
                [
                  ["bride", "Страна на невестата", brideGuests],
                  ["groom", "Страна на младоженецот", groomGuests],
                  ...(sideView === "all" && unassignedGuests.length > 0 ? [["none", "Недоделени", unassignedGuests] as const] : []),
                ] as const
              )
                .filter(([key]) => sideView === "all" || key === sideView)
                .map(([key, title, list]) => {
                  const isCollapsed = Boolean(collapsed[key]);
                  return (
                    <div key={key} className={key === "none" ? "sm:col-span-2" : undefined} style={COLUMN_STYLE}>
                      <h2 className="panel-t cg-col-h">
                        <button
                          type="button"
                          className="cg-col-toggle"
                          aria-expanded={!isCollapsed}
                          onClick={() => setCollapsed((c) => ({ ...c, [key]: !isCollapsed }))}
                        >
                          <span>{title}</span>
                          <span className="cg-side-n">{list.length}</span>
                          <Icon name="down" size="sm" className="cg-col-chev" />
                        </button>
                      </h2>
                      {isCollapsed ? null : list.length === 0 ? (
                        <p style={{ color: "var(--muted)", fontSize: 13.5 }}>{emptyText}</p>
                      ) : (
                        list.map(renderGuestRow)
                      )}
                    </div>
                  );
                })}
            </div>
          </>
        ) : (
          <div style={COLUMN_STYLE}>
            {visibleGuests.length === 0 ? <p style={{ color: "var(--muted)", fontSize: 13.5 }}>{emptyText}</p> : visibleGuests.map(renderGuestRow)}
          </div>
        )}

        </>
      )}

      {openGuest ? (
        <GuestDetail
          guest={openGuest}
          showSide={isWedding}
          share={share}
          actions={sendActions}
          sendBlockedBy={canSend(openGuest) || !sendingEnabled ? null : openGuest.side}
          sendingEnabled={sendingEnabled}
          greetingsEnabled={greetingsEnabled}
          menus={menus}
          canEditMenus={canManage(openGuest)}
          onMenusSaved={(saved) => {
            setGuests((prev) => prev.map((g) => (g.id === saved.id ? saved : g)));
            void refreshStats().catch(() => undefined);
          }}
          onClose={closeDetail}
        />
      ) : null}
      {bulkOpen ? <BulkSendDialog guests={visibleGuests.filter(canSend)} share={share} actions={sendActions} onClose={closeBulk} /> : null}
    </div>
  );
}
