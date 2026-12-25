"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { AddGuestStatus, Guest, GuestAttendance, GuestSide, GuestStats, InvitationChannel, RsvpStatus } from "@/lib/couple/guests";
import { ADD_STATUS_OPTIONS, ATTENDANCE_LABELS, ATTENDANCE_NEEDS_LINKS_NOTE, MANUAL_GUEST_BADGE, STATUS_LABELS, GROUP_LABEL } from "@/lib/couple/guest-labels";
import {
  ORIGIN_OPTIONS,
  exportFilterOptions,
  groupNames,
  isManualGuest,
  matchesGroup,
  NO_GROUP,
  matchesOrigin,
  matchesSeat,
  seatSummary,
  tableLabels,
  type GuestSeatMap,
  type OriginFilter,
  type SeatFilter,
} from "@/lib/couple/guest-filters";
import { isGuestDone, menusChangedText } from "@/lib/couple/guest-menus";
import { jsonOrThrow } from "@/lib/couple/client-utils";
import { GuestDetail } from "@/components/couple/guests/GuestDetail";
import { GuestsSummary } from "@/components/couple/guests/GuestsSummary";
import { BulkSendDialog, SendOutcomeLine, SendWindow, type SendActions, type SendOutcome, type ShareContext } from "@/components/couple/guests/InviteSend";
import { formatVenueDateTime } from "@/lib/date";
import { Icon } from "@/components/venue/shell/Icon";
import { usePaged } from "@/components/venue/dashboard/ShowMore";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { AddPanel } from "@/components/shared/AddPanel";
import { AnswersInbox } from "@/components/couple/guests/AnswersInbox";
import { ReminderPanel, type ReminderView } from "@/components/couple/guests/ReminderPanel";
import { overInvited, overInvitedLabel } from "@/lib/couple/rsvp-answer-view";
import { DOT } from "@/lib/dot";
import "@/components/couple/guests/guest-list-extras.css";

const STATUS_OPTIONS = (Object.keys(STATUS_LABELS) as RsvpStatus[]).map((value) => ({ value, label: STATUS_LABELS[value] }));

/** SEC-021: when the public invitation link last changed a guest's answer, in venue time. */
function formatLinkChange(iso: string): string {
  return formatVenueDateTime(iso, { year: false, time: true });
}

const SIDE_OPTIONS: { value: GuestSide; label: string }[] = [
  { value: "bride", label: "Страна на невестата" },
  { value: "groom", label: "Страна на младоженецот" },
  { value: "shared", label: "Заедничка" },
];

/** The side `<select>` on a row: short labels, the column titles are already above. */
const ROW_SIDE_OPTIONS: { value: GuestSide; label: string }[] = [
  { value: "bride", label: "Невеста" },
  { value: "groom", label: "Младоженец" },
  { value: "shared", label: "Заедничка" },
];

/** What came of emailing one guest, as a sentence; the counts are for a list. */
function oneEmailOutcome(name: string, total: { sent: number; already: number; skipped: number }): SendOutcome {
  if (total.sent > 0) return { ok: true, text: `Поканата за ${name} е испратена.` };
  if (total.already > 0) return { ok: true, text: `${name} веќе ја има поканата.` };
  if (total.skipped > 0) return { ok: false, text: `${name} нема Email адреса.` };
  return { ok: false, text: `Поканата за ${name} не е испратена. Проверете ја адресата и обидете се повторно.` };
}

/** A side's guests, ten at a time, as one list of rows that open. */
function GuestRows({ guests, resetKey, render }: { guests: Guest[]; resetKey: string; render: (guest: Guest) => React.ReactNode }) {
  const { visible, showMore } = usePaged(guests, resetKey);
  return (
    <>
      <div className="cg-list">{visible.map(render)}</div>
      {showMore}
    </>
  );
}

/** What a group's guests share: one attendance for all, or mixed. */
function groupAttendanceStatus(members: Guest[]): string {
  const kinds = new Set(members.map((g) => g.attendance ?? "all_day"));
  if (kinds.size !== 1) return "мешано";
  return kinds.has("restaurant_only") ? "сите само ресторан" : "сите цел ден";
}

/** "Класично 3 · Посно 1" for a confirmed guest with 2+ menus, "Нема избрано мени" while unfinished; "" otherwise. */
function menuSummary(guest: Guest, menus: { id: string; name: string }[]): string {
  if (menus.length < 2 || guest.rsvp_status !== "confirmed") return "";
  if (!isGuestDone(guest, menus.map((m) => m.id))) return "Нема избрано мени";
  const parts = menus.filter((m) => (guest.menu_counts[m.id] ?? 0) > 0).map((m) => `${m.name} ${guest.menu_counts[m.id]}`);
  if ((guest.no_meal_count ?? 0) > 0) parts.push(`Деца без оброк ${guest.no_meal_count}`);
  return parts.join(DOT);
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
function importResultText(result: { imported: number; skipped: number; skippedNames?: string[]; warnings?: string[]; warningCount?: number }): string {
  const added = `Додадени: ${result.imported}.${result.warnings?.length ? ` Проверете: ${result.warnings.join(" ")}${(result.warningCount ?? 0) > result.warnings.length ? ` (и уште ${(result.warningCount ?? 0) - result.warnings.length})` : ""}` : ""}`;
  if (result.skipped === 0) return added;
  const names = result.skippedNames ?? [];
  if (names.length === 0) return `${added} Прескокнати (веќе постојат): ${result.skipped}.`;
  const more = result.skipped - names.length;
  return `${added} Прескокнати (веќе постојат): ${names.join(", ")}${more > 0 ? ` и уште ${more}` : ""}.`;
}

/** Which of the file's columns the import read, and which it left out. */
function importColumnsText(columns?: { recognised: string[]; ignored: string[] }): string {
  if (!columns || columns.recognised.length === 0) return "";
  return ` Препознаени колони: ${columns.recognised.join(", ")}.${columns.ignored.length > 0 ? ` Прескокнати колони: ${columns.ignored.join(", ")}.` : ""}`;
}

type SentFilter = "" | "sent" | "unsent";

/** A long list of invitations goes out in parts, so no single request runs for minutes. */
const EMAILS_PER_REQUEST = 50;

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
      {newer ? <span role="status" style={{ fontSize: "var(--fs-md)" }}>Има нови промени - освежете.</span> : null}
      {error ? <span role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)" }}>{error}</span> : null}
    </>
  );
}

export function GuestsClient({
  initialGuests,
  initialStats,
  eventType,
  share,
  sendingEnabled = true,
  personalLinks = true,
  greetingsEnabled = false,
  newGuestIds = [],
  newestReplyAt = null,
  pendingAnswers = 0,
  deadlineText = null,
  initialMenuFilter = "",
  seatsByGuest = null,
  reminder = null,
}: {
  initialGuests: Guest[];
  initialStats: GuestStats;
  eventType: string;
  /** For sending invitations (A9); missing or slug-less means no invitation yet. */
  share?: ShareContext;
  /** The package includes `personal_invite_links` (A9). */
  sendingEnabled?: boolean;
  /** The package has personal invitation links; without them "Присуство" would do nothing, so it is not offered. */
  personalLinks?: boolean;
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
  /**
   * Pack D: where each seated guest sits (seating plan, read-only). null =
   * the package has no seating, so the table filter and column are left out.
   */
  seatsByGuest?: GuestSeatMap | null;
  /** The guests' reminder, shown under the list and fed by it (null = not in the package). */
  reminder?: ReminderView | null;
}) {
  const readOnly = useReadOnly();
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
  /** null until the couple picks one by hand: the group's shared attendance is only a suggestion. */
  const [pickedAttendance, setAttendance] = useState<GuestAttendance | null>(null);
  // "Сè уште не е потврдено" is the existing "pending" answer, so the default changes nothing.
  const [addStatus, setAddStatus] = useState<AddGuestStatus>("pending");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The add form's own error, next to its button; `error` is for everything else on the page. */
  const [addError, setAddError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<RsvpStatus | "">("");
  const [menuFilter, setMenuFilter] = useState<string>(initialMenuFilter);
  const [sentFilter, setSentFilter] = useState<SentFilter>("");
  const [onlyNew, setOnlyNew] = useState(false);
  const [originFilter, setOriginFilter] = useState<OriginFilter>("");
  const [seatFilter, setSeatFilter] = useState<SeatFilter>("");
  const [groupFilter, setGroupFilter] = useState("");
  const [moreFilters, setMoreFilters] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [exportChoice, setExportChoice] = useState("all");
  const [sideView, setSideView] = useState<"all" | GuestSide>("all");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const sideListRef = useRef<HTMLDivElement>(null);
  const [openGuestId, setOpenGuestId] = useState<string | null>(null);
  const closeDetail = useCallback(() => setOpenGuestId(null), []);
  const [sendGuestId, setSendGuestId] = useState<string | null>(null);
  const closeSend = useCallback(() => setSendGuestId(null), []);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [sendOutcome, setSendOutcome] = useState<SendOutcome | null>(null);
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

  /** Each window opens without the last sending's message. */
  function openDetail(guestId: string) {
    setSendOutcome(null);
    setOpenGuestId(guestId);
  }

  /** From a guest's row, or in place of their details. */
  function openSend(guestId: string) {
    setSendOutcome(null);
    setOpenGuestId(null);
    setSendGuestId(guestId);
  }

  function openBulk() {
    setSendOutcome(null);
    setBulkOpen(true);
  }

  const sendActions: SendActions = {
    outcome: sendOutcome,
    async markSent(guestIds: string[], channel: InvitationChannel) {
      setSendOutcome(null);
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
        setSendOutcome({ ok: false, text: err instanceof Error ? err.message : "Не успеа означувањето на поканите." });
      }
    },
    async emailInvites(guestIds: string[], resend?: boolean) {
      setSendOutcome(null);
      const total = { sent: 0, already: 0, skipped: 0, failed: 0 };
      let refused: string | null = null;
      for (let i = 0; i < guestIds.length && refused === null; i += EMAILS_PER_REQUEST) {
        try {
          const part = await jsonOrThrow(
            await fetch("/api/couple/guests/email", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ guest_ids: guestIds.slice(i, i + EMAILS_PER_REQUEST), ...(resend ? { resend } : {}) }),
            }),
          );
          total.sent += part.sent;
          total.already += part.already;
          total.skipped += part.skipped;
          total.failed += part.failed;
        } catch (err) {
          refused = err instanceof Error ? err.message : "Не успеа праќањето на поканите.";
        }
      }
      // Also after a refusal: some invitations may have left, and the list has to show which.
      try {
        await reload();
      } catch (err) {
        refused ??= err instanceof Error ? err.message : "Не успеа вчитувањето на гостите.";
      }
      const one = guestIds.length === 1 ? guests.find((g) => g.id === guestIds[0]) : undefined;
      const summary =
        `Испратени email покани: ${total.sent}. Без email адреса: ${total.skipped}. Неуспешни: ${total.failed}.` +
        (total.already > 0 ? ` Веќе испратени: ${total.already}.` : "");
      setSendOutcome(refused !== null ? { ok: false, text: refused } : one ? oneEmailOutcome(one.full_name, total) : { ok: true, text: summary });
    },
  };

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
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
            group_name: groupName.trim() || null,
            rsvp_status: addStatus,
            attendance,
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
      setAddStatus("pending");
      setAttendance(null);
      setGroupName("");
      await refreshStats();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Не успеа додавањето на гостинот.");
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

  async function handleGroupAttendance(group: string, value: GuestAttendance) {
    // A mixed group holds choices made one by one, and there is no undo: ask first.
    const members = guests.filter((g) => g.group_name === group);
    const differing = members.filter((g) => (g.attendance ?? "all_day") !== value);
    if (differing.length > 0 && differing.length < members.length) {
      const who = differing.length === 1 ? "1 гостин" : `${differing.length} гости`;
      const other = value === "all_day" ? "restaurant_only" : "all_day";
      const question = `Во групата „${group}“ ${who} ${differing.length === 1 ? "има" : "имаат"} „${ATTENDANCE_LABELS[other]}“. Да ги сменам сите на „${ATTENDANCE_LABELS[value]}“?`;
      if (!window.confirm(question)) return;
    }
    setGroupError(null);
    setNotice(null);
    setGroupBusy(true);
    try {
      const result = await jsonOrThrow(
        await fetch("/api/couple/guests/group", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ group, attendance: value }),
        }),
      );
      setGuests((prev) => prev.map((g) => (g.group_name === group ? { ...g, attendance: value } : g)));
      const count = typeof result?.count === "number" ? result.count : 0;
      setNotice(`Група „${group}“: ${count} ${count === 1 ? "гостин" : "гости"} - ${ATTENDANCE_LABELS[value]}.`);
      // The write moved each guest's `updated_at`; fetch the fresh ones so a later edit in the details is not refused as stale.
      await reload().catch(() => undefined);
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Не успеа ажурирањето на групата.");
    } finally {
      setGroupBusy(false);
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
      setNotice(importResultText(result) + importColumnsText(result.columns));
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

  const groups = useMemo(() => groupNames(guests), [guests]);
  // A group whose guests all share one attendance suggests it for the new guest.
  const typedGroup = groupName.trim().replace(/\s+/g, " ");
  const typedKinds = new Set(guests.filter((g) => typedGroup !== "" && g.group_name === typedGroup).map((g) => g.attendance ?? "all_day"));
  const attendance: GuestAttendance = pickedAttendance ?? (personalLinks && typedKinds.size === 1 ? [...typedKinds][0] : "all_day");
  // A chosen group that no longer has guests stops filtering (it is no longer among the options).
  const shownGroupFilter = groupFilter === "" || groupFilter === NO_GROUP || groups.includes(groupFilter) ? groupFilter : "";
  const moreFiltersSet = [originFilter, shownGroupFilter, seatFilter].filter((v) => v !== "").length;

  const visibleGuests = useMemo(() => {
    const q = query.trim().toLowerCase();
    return guests.filter(
      (g) =>
        (!(onlyNew && hasNew) || newIds.has(g.id)) &&
        (!q || g.full_name.toLowerCase().includes(q) || (g.phone ?? "").toLowerCase().includes(q) || (g.email ?? "").toLowerCase().includes(q)) &&
        (!statusFilter || g.rsvp_status === statusFilter) &&
        (!menuFilter || matchesMenuFilter(g, menuFilter, menuIds)) &&
        (!sentFilter || (sentFilter === "sent") === (g.invitation_sent_at !== null)) &&
        matchesOrigin(g, originFilter) &&
        matchesGroup(g, shownGroupFilter) &&
        (!seatsByGuest || matchesSeat(seatsByGuest[g.id], seatFilter)),
    );
  }, [guests, query, statusFilter, menuFilter, sentFilter, menuIds, onlyNew, hasNew, newIds, originFilter, shownGroupFilter, seatFilter, seatsByGuest]);

  const manualCount = useMemo(() => guests.filter(isManualGuest).length, [guests]);
  const tables = useMemo(() => (seatsByGuest ? tableLabels(seatsByGuest) : []), [seatsByGuest]);
  const exportOptions = useMemo(
    () => exportFilterOptions(seatsByGuest ?? {}, { isWedding, groups }),
    [seatsByGuest, isWedding, groups],
  );
  // A choice whose group or table is gone falls back to everyone.
  const shownExportChoice = exportOptions.some((o) => o.value === exportChoice) ? exportChoice : "all";
  const activeGroup = shownGroupFilter !== "" && shownGroupFilter !== NO_GROUP ? shownGroupFilter : null;
  const groupMembers = useMemo(() => (activeGroup ? guests.filter((g) => g.group_name === activeGroup) : []), [guests, activeGroup]);

  // A new search or filter starts every list from its first rows.
  const listKey = [query, statusFilter, menuFilter, sentFilter, onlyNew, originFilter, shownGroupFilter, seatFilter, sideView].join("|");

  const openGuest = guests.find((g) => g.id === openGuestId) ?? null;
  const sendGuest = guests.find((g) => g.id === sendGuestId) ?? null;

  function renderGuestRow(guest: Guest) {
    const unsent = guest.invitation_sent_at === null;
    const menuText = menuSummary(guest, menus);
    const seat = seatSummary(seatsByGuest?.[guest.id]);
    const seatText = seat.table ? `${seat.table}${seat.seat ? `, столче ${seat.seat}` : ""}` : "";
    const over = overInvited(guest.rsvp_status, guest.party_size, guest.invited_party_size);
    const facts: [string, React.ReactNode][] = [
      ["Телефон", guest.phone || "-"],
      ["Мени", menuText || "-"],
      ["Место", seatText || "-"],
      [GROUP_LABEL, guest.group_name ? <span className="cg-group">{guest.group_name}</span> : "-"],
      ["Покана", unsent ? <span className="cg-unsent">Неиспратена покана</span> : "Испратена"],
      ["Додаден", isManualGuest(guest) ? <span className="cg-manual">{MANUAL_GUEST_BADGE}</span> : "Преку поканата"],
      ...(personalLinks && guest.attendance === "restaurant_only" ? ([["Присуство", ATTENDANCE_LABELS.restaurant_only]] as [string, React.ReactNode][]) : []),
      ...((guest.household_names ?? []).length > 0 ? ([["Доаѓа со", guest.household_names!.join(", ")]] as [string, React.ReactNode][]) : []),
      ...(guest.notes ? ([["Белешка", guest.notes]] as [string, React.ReactNode][]) : []),
      ...(guest.rsvp_changed_via_link_at ? ([["Одговор преку поканата", formatLinkChange(guest.rsvp_changed_via_link_at)]] as [string, React.ReactNode][]) : []),
    ];
    return (
      // One guest at a time: the shared name closes the last one when another opens.
      <details key={guest.id} name="cg-guest" className="cg-item" data-unsent={unsent ? "true" : "false"}>
        <summary className="cg-sum">
          <span className="cg-sum-n">
            <b>{guest.full_name}</b>
            {newIds.has(guest.id) ? <span className="change-mark">Ново</span> : null}
            {over > 0 ? <span className="cg-over">{overInvitedLabel(over)}</span> : null}
          </span>
          <span className="cg-sum-c">
            {guest.party_size} {guest.party_size === 1 ? "гостин" : "гости"}
          </span>
          <span className={`cg-pill cg-st-${guest.rsvp_status}`}>{STATUS_LABELS[guest.rsvp_status] ?? guest.rsvp_status}</span>
          <Icon name="down" size="sm" className="cg-sum-chev" />
        </summary>
        <div className="cg-body">
          <dl className="cg-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="cg-acts">
            {readOnly ? null : (
              <>
                <select
                  aria-label={`Статус за ${guest.full_name}`}
                  className="fld"
                  value={guest.rsvp_status}
                  onChange={(e) => handleStatusChange(guest.id, e.target.value as RsvpStatus)}
                >
                  {STATUS_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {isWedding ? (
                  <select
                    aria-label={`Страна за ${guest.full_name}`}
                    className="fld"
                    value={guest.side ?? ""}
                    onChange={(e) => handleSideChange(guest.id, e.target.value as GuestSide)}
                  >
                    {guest.side === null ? (
                      <option value="" disabled>
                        Без страна
                      </option>
                    ) : null}
                    {ROW_SIDE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : null}
              </>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => openDetail(guest.id)} aria-label={`Детали за ${guest.full_name}`}>
              {readOnly ? "Детали" : "Измени"}
            </button>
            {sendingEnabled && !readOnly ? (
              <button type="button" className="btn btn-ghost" onClick={() => openSend(guest.id)} aria-label={`Прати покана на ${guest.full_name}`}>
                Прати покана
              </button>
            ) : null}
            {readOnly ? null : (
              <button type="button" onClick={() => handleDelete(guest.id)} aria-label={`Избриши ${guest.full_name}`} className="btn btn-ghost cg-del">
                Избриши
              </button>
            )}
          </div>
        </div>
      </details>
    );
  }

  const brideGuests = visibleGuests.filter((g) => g.side === "bride");
  const groomGuests = visibleGuests.filter((g) => g.side === "groom");
  const sharedGuests = visibleGuests.filter((g) => g.side === "shared");
  const unassignedGuests = visibleGuests.filter((g) => g.side === null);
  const emptyText = guests.length === 0 ? "Сè уште нема додадено гости." : "Нема гости за овој филтер.";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <GuestsSummary stats={stats} canSendNumbers manualCount={manualCount} pendingAnswers={pending} />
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
            <input className="fld cg-full" aria-label="Име и презиме" placeholder="Име и презиме" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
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
                placeholder="-"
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
            <label className="cg-field">
              <span className="lab-s">{GROUP_LABEL} (по желба)</span>
              <input
                className="fld"
                aria-label={`${GROUP_LABEL} (по желба)`}
                list="cg-group-names"
                maxLength={60}
                autoComplete="off"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
              />
              <datalist id="cg-group-names">
                {groups.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </label>
            {personalLinks ? (
              <label className="cg-field">
                <span className="lab-s">Присуство</span>
                <select aria-label="Присуство на гостинот" className="fld" value={attendance} onChange={(e) => setAttendance(e.target.value as GuestAttendance)}>
                  {(Object.keys(ATTENDANCE_LABELS) as GuestAttendance[]).map((value) => (
                    <option key={value} value={value}>
                      {ATTENDANCE_LABELS[value]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className={`cg-field${isWedding === personalLinks ? "" : " cg-lone"}`}>
              <span className="lab-s">Одговор</span>
              <select aria-label="Одговор на гостинот" className="fld" value={addStatus} onChange={(e) => setAddStatus(e.target.value as AddGuestStatus)}>
                {ADD_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <input
              className="fld cg-rest"
              style={{ "--cg-rest": String(4 - ((4 + Number(isWedding) + Number(personalLinks)) % 4)) } as React.CSSProperties}
              aria-label="Белешки (по желба)"
              placeholder="Белешки (по желба)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            {personalLinks ? null : (
              <p className="cg-span2" style={{ margin: 0, fontSize: "var(--fs-sm)", color: "var(--muted)" }}>
                {ATTENDANCE_NEEDS_LINKS_NOTE}
              </p>
            )}
            {addError ? (
              <p role="alert" className="cg-span2" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>
                {addError}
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
          <button type="button" className="btn btn-ghost cg-morebtn" aria-expanded={moreFilters} aria-controls="cg-more-filters" onClick={() => setMoreFilters((o) => !o)}>
            Повеќе филтри{moreFiltersSet > 0 ? ` (${moreFiltersSet})` : ""}
            <Icon name="down" size="sm" className="cg-sum-chev" />
          </button>
        </div>
        <div id="cg-more-filters" hidden={!moreFilters} className={`cg-filters cg-filters-x${1 + (seatsByGuest ? 1 : 0) + (groups.length > 0 ? 1 : 0)}`}>
          <select aria-label="Филтер по начин на додавање" className="fld" value={originFilter} onChange={(e) => setOriginFilter(e.target.value as OriginFilter)}>
            <option value="">Рачно додадени / Дигитални</option>
            {ORIGIN_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {groups.length > 0 ? (
            <select aria-label="Филтер по група" className="fld" value={shownGroupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
              <option value="">Сите групи</option>
              <option value={NO_GROUP}>Без група</option>
              {groups.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          ) : null}
          {seatsByGuest ? (
            <select aria-label="Филтер по маса" className="fld" value={seatFilter} onChange={(e) => setSeatFilter(e.target.value as SeatFilter)}>
              <option value="">Маса / седиште</option>
              <option value="seated">Со доделена маса</option>
              <option value="unseated">Без маса</option>
              {tables.map((t) => (
                <option key={t} value={`table:${t}`}>
                  {t}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <div id="invites" className="cg-tools">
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
          {sendingEnabled && !readOnly ? (
            <button type="button" className="btn btn-gold" onClick={openBulk}>
              Масовно праќање
            </button>
          ) : null}
          <details className="cg-export">
            <summary className="btn btn-ghost">Извоз</summary>
            <div className="cg-export-menu">
              <label className="cg-field">
                <span className="lab-s">Кои гости</span>
                <select aria-label="Кои гости да се извезат" className="fld" value={shownExportChoice} onChange={(e) => setExportChoice(e.target.value)}>
                  {exportOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <a href={`/api/couple/guests/export/xlsx?filter=${encodeURIComponent(shownExportChoice)}`} className="btn btn-ghost" download>
                Извези Excel
              </a>
              <a href={`/api/couple/guests/export?filter=${encodeURIComponent(shownExportChoice)}`} className="btn btn-ghost" download>
                Извези CSV
              </a>
              <a href={`/couple/guests/print?filter=${encodeURIComponent(shownExportChoice)}`} className="btn btn-ghost" target="_blank" rel="noopener noreferrer">
                Печати листа
              </a>
            </div>
          </details>
          {readOnly ? null : (
            <label className="btn btn-ghost" style={{ cursor: "pointer", position: "relative" }}>
              Увези CSV
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleImport}
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer" }}
              />
            </label>
          )}
        </div>
        {activeGroup && personalLinks && !readOnly ? (
          <div className="cg-groupbar" role="group" aria-label={`Присуство за групата ${activeGroup}`}>
            <p className="cg-groupbar-t">
              Група „{activeGroup}“: {groupMembers.length} {groupMembers.length === 1 ? "гостин" : "гости"}
              <span className="cg-groupbar-s"> · {groupAttendanceStatus(groupMembers)}</span>
            </p>
            <div className="cg-groupbar-b">
              <button type="button" className="btn btn-ghost" disabled={groupBusy} onClick={() => void handleGroupAttendance(activeGroup, "restaurant_only")}>
                Цела група: само ресторан
              </button>
              <button type="button" className="btn btn-ghost" disabled={groupBusy} onClick={() => void handleGroupAttendance(activeGroup, "all_day")}>
                Цела група: цел ден
              </button>
            </div>
            {groupError ? (
              <p role="alert" className="cg-groupbar-e">
                {groupError}
              </p>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0, overflowWrap: "anywhere" }}>
            {error}
          </p>
        ) : null}
        {openGuest || sendGuest || bulkOpen ? null : <SendOutcomeLine outcome={sendOutcome} />}
        {notice ? (
          <p role="status" style={{ color: "var(--ok)", fontSize: "var(--fs-md)", margin: 0, overflowWrap: "anywhere" }}>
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
                  ["shared", "Заедничка", sharedGuests.length],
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
                  ...(sideView === "shared" || (sideView === "all" && sharedGuests.length > 0) ? [["shared", "Заедничка страна", sharedGuests] as const] : []),
                  ...(sideView === "all" && unassignedGuests.length > 0 ? [["none", "Недоделени", unassignedGuests] as const] : []),
                ] as const
              )
                .filter(([key]) => sideView === "all" || key === sideView)
                .map(([key, title, list]) => {
                  const isCollapsed = Boolean(collapsed[key]);
                  return (
                    <div key={key} className={key === "none" || key === "shared" ? "sm:col-span-2" : undefined} style={COLUMN_STYLE}>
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
                        <p style={{ color: "var(--muted)", fontSize: "var(--fs-md)" }}>{emptyText}</p>
                      ) : (
                        <GuestRows guests={list} resetKey={listKey} render={renderGuestRow} />
                      )}
                    </div>
                  );
                })}
            </div>
          </>
        ) : (
          <div style={COLUMN_STYLE}>
            {visibleGuests.length === 0 ? <p style={{ color: "var(--muted)", fontSize: "var(--fs-md)" }}>{emptyText}</p> : <GuestRows guests={visibleGuests} resetKey={listKey} render={renderGuestRow} />}
          </div>
        )}

        </>
      )}

      {reminder && share ? <ReminderPanel initial={reminder} guests={guests} share={share} /> : null}

      {openGuest ? (
        <GuestDetail
          guest={openGuest}
          showSide={isWedding}
          onSend={sendingEnabled ? () => openSend(openGuest.id) : undefined}
          personalLinks={personalLinks}
          greetingsEnabled={greetingsEnabled}
          menus={menus}
          onMenusSaved={(saved) => {
            setGuests((prev) => prev.map((g) => (g.id === saved.id ? saved : g)));
            void refreshStats().catch(() => undefined);
          }}
          onClose={closeDetail}
        />
      ) : null}
      {sendGuest ? <SendWindow guest={sendGuest} share={share} actions={sendActions} onClose={closeSend} /> : null}
      {bulkOpen ? <BulkSendDialog guests={(sendingEnabled ? visibleGuests : [])} share={share} actions={sendActions} onClose={closeBulk} /> : null}
    </div>
  );
}
