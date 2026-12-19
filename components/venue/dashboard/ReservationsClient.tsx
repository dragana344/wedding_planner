"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useEffect, useState } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import { PhoneQuickContact } from "@/components/shared/PhoneQuickContact";
import { usePaged } from "./ShowMore";
import { addDaysToIso, formatVenueDatePadded } from "@/lib/date";
import { countOf } from "@/lib/plural";
import { useVenueToday } from "@/components/venue/shell/useVenueToday";
import { searchReservationsViaApi } from "@/lib/venue/event-lists-client";
import type { ReservationSearchHit, SearchResult } from "@/lib/venue/venue-search";
import { type RoomWithSeatTotal } from "@/lib/venue/rooms";
import {
  listReservationsForDate,
  applyReservationCountChange,
  isActiveReservation,
  RESERVATION_STATUS_META,
  type Reservation,
  type ReservationCounts,
  type ReservationStatus,
} from "@/lib/venue/reservations";
import { errorMessage } from "@/lib/venue/user-error";
import { setReservationStatusViaApi, deleteReservationViaApi } from "@/lib/venue/reservations-client";
import { getVenueLogoUrl } from "@/lib/venue/venue-profile";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { ReservationWizard } from "./ReservationWizard";
import { useStaffNameGate } from "@/components/venue/shell/StaffNamePrompt";

const LOAD_ERROR = "Податоците за резервациите не можеа да се вчитаат.";
const SEARCH_ERROR = "Пребарувањето не успеа. Обидете се повторно.";

export function ReservationsClient({
  venueId,
  initialCounts,
  rooms,
}: {
  venueId: string;
  /** Counted in the database (no row cap), then kept in step with this page's own changes. */
  initialCounts: ReservationCounts;
  rooms: RoomWithSeatTotal[];
}) {
  const { token: managerToken } = useManagerElevation();
  const readOnly = useReadOnly();
  // 0190: an archived hall still names its past bookings, but takes no new ones.
  const activeRooms = rooms.filter((r) => !r.archived_at);
  // Decision 6: without a manager login, each change carries the staff member's own name.
  const staff = useStaffNameGate();

  // Project C: the venue's own logo, watermarked over the floor plan.
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  useEffect(() => {
    getVenueLogoUrl(venueId)
      .then(setLogoUrl)
      .catch(() => {});
  }, [venueId]);

  // ---- overall stats (venue-wide, independent of the day being viewed) ----
  // Cancelled and completed bookings stay as history (0174) but aren't counted.
  const [counts, setCounts] = useState(initialCounts);

  // Decision 8: Skopje's date (not the device clock), moving on at midnight
  // and when the tab returns; a list left on "today" follows it to the new day.
  const today = useVenueToday();
  // The day being listed (and where a new booking lands afterwards).
  const [date, setDate] = useState(today);
  const [seenToday, setSeenToday] = useState(today);
  if (seenToday !== today) {
    setSeenToday(today);
    if (date === seenToday) setDate(today);
  }
  const [wizardOpen, setWizardOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const failedToLoad = () => setLoadError(LOAD_ERROR);
  // Phones: which reservation row is expanded to show its contact + actions.
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.("(max-width: 900px)");
    if (!mq) return;
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  // ---- day list: every reservation on the selected date, across all rooms
  // (independently filterable), with seat/free/cancel actions ----
  const [dayReservations, setDayReservations] = useState<Reservation[]>([]);
  const [listRoomFilter, setListRoomFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!date) {
      setDayReservations([]);
      return;
    }
    // "Претходен ден" clicked twice quickly: the older day's answer must not
    // overwrite the newer one.
    let cancelled = false;
    listReservationsForDate(venueId, date)
      .then((list) => {
        if (!cancelled) setDayReservations(list);
      })
      .catch(() => {
        if (!cancelled) failedToLoad();
      });
    return () => {
      cancelled = true;
    };
  }, [venueId, date, refreshTick]);

  const filteredDayReservations = dayReservations.filter((r) => listRoomFilter === "all" || r.room_id === listRoomFilter);
  // Live bookings first; cancelled/completed ones sit in a collapsed group
  // below so staff can still see the day's history.
  const activeDayReservations = filteredDayReservations.filter(isActiveReservation);
  const pastDayReservations = filteredDayReservations.filter((r) => !isActiveReservation(r));
  const [showPast, setShowPast] = useState(false);
  // 10 at a time; a new day or hall starts over.
  const dayPage = usePaged(activeDayReservations, `${date}|${listRoomFilter}`);

  // Decision 7: the search box asks the database over every date (name,
  // phone, date, hall) once typing pauses; a hit jumps the list to its day.
  const trimmedSearch = search.trim();
  const [searchResult, setSearchResult] = useState<(SearchResult<ReservationSearchHit> & { q: string }) | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  useEffect(() => {
    if (!trimmedSearch) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchReservationsViaApi(trimmedSearch, controller.signal)
        .then((result) => {
          setSearchResult({ ...result, q: trimmedSearch });
          setSearchError(null);
        })
        .catch((err) => {
          if (err?.name !== "AbortError") setSearchError(SEARCH_ERROR);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedSearch]);
  const shownSearch = searchResult && searchResult.q === trimmedSearch ? searchResult : null;

  function jumpToHit(hit: ReservationSearchHit) {
    setSearch("");
    setListRoomFilter("all");
    setDate(hit.date);
    setOpenRowId(hit.id);
  }

  function handleCreated(created: Reservation) {
    setWizardOpen(false);
    setCounts((prev) => applyReservationCountChange(prev, null, created.status));
    setDate(created.date);
    if (created.date === date) setDayReservations((prev) => [...prev, created].sort((a, b) => a.start_time.localeCompare(b.start_time)));
    setNotice(`Резервацијата за ${created.guest_name} е зачувана (${formatVenueDatePadded(created.date)}, ${created.start_time.slice(0, 5)}).`);
  }

  function setStatusLocally(id: string, status: ReservationStatus) {
    const before = findReservation(id)?.status ?? null;
    if (before !== null) setCounts((prev) => applyReservationCountChange(prev, before, status));
    setDayReservations((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
  }
  function findReservation(id: string) {
    return dayReservations.find((r) => r.id === id);
  }

  // Cancelling keeps the record (status 'cancelled', audited — 0174); it
  // frees the tables and moves the row to "Откажани / завршени". Project B
  // §6: a mini event's table claim follows the event, so cancelling it
  // cancels the event itself (manager only); the event can be reopened, or
  // deleted for good, from its own page.
  function handleCancel(id: string) {
    staff.withName((staffName) => void cancel(id, staffName));
  }
  async function cancel(id: string, staffName: string | null) {
    const reservation = findReservation(id);
    const who = reservation ? ` на ${reservation.guest_name}` : "";
    const confirmMessage = reservation?.event_id
      ? `Да се откаже мини настанот${who}? Настанот ќе биде означен како откажан и масите се ослободуваат.`
      : `Да се откаже резервацијата${who}? Масите се ослободуваат, а резервацијата останува во списокот како откажана.`;
    if (!window.confirm(confirmMessage)) return;
    setError(null);
    try {
      await setReservationStatusViaApi(id, "cancelled", managerToken, staffName);
      setStatusLocally(id, "cancelled");
    } catch (err) {
      setError(errorMessage(err, "Не успеа откажувањето на резервацијата. Обидете се повторно."));
    }
  }

  // reserved -> seated (table now occupied); seated -> completed ("guests
  // left": the table frees up and the booking stays as history).
  function handleToggleOccupied(id: string, currentStatus: ReservationStatus) {
    staff.withName((staffName) => void toggleOccupied(id, currentStatus, staffName));
  }
  async function toggleOccupied(id: string, currentStatus: ReservationStatus, staffName: string | null) {
    setError(null);
    const next: ReservationStatus = currentStatus === "reserved" ? "seated" : "completed";
    try {
      await setReservationStatusViaApi(id, next, managerToken, staffName);
      setStatusLocally(id, next);
    } catch (err) {
      setError(errorMessage(err, "Не успеа промената на резервацијата. Обидете се повторно."));
    }
  }

  // A cancelled booking back to "Резервирано" (the server re-checks its tables).
  function handleRestore(id: string) {
    staff.withName((staffName) => void restore(id, staffName));
  }
  async function restore(id: string, staffName: string | null) {
    setError(null);
    try {
      await setReservationStatusViaApi(id, "reserved", managerToken, staffName);
      setStatusLocally(id, "reserved");
    } catch (err) {
      setError(errorMessage(err, "Не успеа враќањето на резервацијата. Обидете се повторно."));
    }
  }

  // "Избриши засекогаш": only for a cancelled/completed ordinary booking,
  // named in the question, audited with its details.
  function handleHardDelete(id: string) {
    staff.withName((staffName) => void hardDelete(id, staffName));
  }
  async function hardDelete(id: string, staffName: string | null) {
    const r = findReservation(id);
    if (!r) return;
    const what = `${r.guest_name} (${formatVenueDatePadded(r.date)}, ${r.start_time.slice(0, 5)}, ${r.party_size} ${r.party_size === 1 ? "гостин" : "гости"})`;
    if (!window.confirm(`Да се избрише засекогаш резервацијата на ${what}? Ова не може да се врати.`)) return;
    setError(null);
    try {
      await deleteReservationViaApi(id, managerToken, staffName);
      setDayReservations((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      setError(errorMessage(err, "Не успеа бришењето на резервацијата. Обидете се повторно."));
    }
  }

  function renderRow(r: Reservation) {
    const status = RESERVATION_STATUS_META[r.status];
    const roomForRow = rooms.find((room) => room.id === r.room_id);
    const rowOpen = openRowId === r.id;
    const active = isActiveReservation(r);
    return (
      <div className={`qb-slot-row${rowOpen ? " is-open" : ""}${active ? "" : " is-inactive"}`} key={r.id}>
        {/* Phones: one compact line per reservation; tap for contact + actions. */}
        {isPhone ? (
        <button
          type="button"
          className="qb-rp-head"
          aria-expanded={rowOpen}
          aria-label={`${r.start_time.slice(0, 5)} ${r.guest_name}: детали`}
          onClick={() => setOpenRowId(rowOpen ? null : r.id)}
        >
          <span className="qb-rp-time">{r.start_time.slice(0, 5)}</span>
          <span className="qb-rp-main">
            <b>{r.guest_name}</b>
            <span>
              {[roomForRow?.name, `${r.party_size} ${r.party_size === 1 ? "гостин" : "гости"}`, r.server_name].filter(Boolean).join(" · ")}
            </span>
          </span>
          <span className={`pill ${status.pill}`}>{status.label}</span>
        </button>
        ) : null}
        <span>{r.start_time.slice(0, 5)}</span>
        <span>
          <b>{r.guest_name}</b>
          {r.event_id ? <span className="pill p-info" style={{ marginLeft: 6 }}>Мини настан</span> : null}
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {r.phone}
          <PhoneQuickContact phone={r.phone} compact />
        </span>
        <span>{roomForRow?.name ?? "—"}</span>
        <span>{r.party_size}</span>
        <span>{r.server_name ?? "—"}</span>
        <span className={`pill ${status.pill}`}>{status.label}</span>
        <span className="qb-row-actions" style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {readOnly ? null : active ? (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => handleToggleOccupied(r.id, r.status)}>
                {r.status === "reserved" ? "Зафатена" : "Слободна"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => handleCancel(r.id)}>
                Откажи
              </button>
            </>
          ) : r.event_id ? (
            <span className="muted">Се уредува од страницата на настанот</span>
          ) : (
            <>
              {r.status === "cancelled" && r.date >= today ? (
                <button type="button" className="btn btn-ghost" onClick={() => handleRestore(r.id)}>
                  Врати
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost" style={{ color: "var(--bad)" }} onClick={() => handleHardDelete(r.id)}>
                Избриши засекогаш
              </button>
            </>
          )}
        </span>
        {isPhone && rowOpen ? (
          <div className="qb-rp-detail">
            {r.event_id ? <span className="pill p-info">Мини настан</span> : null}
            <span className="qb-rp-phone">
              <Icon name="phone" size="sm" />
              {r.phone}
              <PhoneQuickContact phone={r.phone} compact />
            </span>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="wrap">
      <section className="tiles tiles-compact" aria-label="Преглед">
        <div className="tile">
          <span className="badge"><Icon name="book" size="lg" /></span>
          <div>
            <div className="num">{counts.total}</div>
            <div className="lab">Вкупно<span className="qb-wide-only"> резервации</span></div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="clock" size="lg" /></span>
          <div>
            <div className="num">{counts.reserved}</div>
            <div className="lab">Резервирани</div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="users" size="lg" /></span>
          <div>
            <div className="num">{counts.seated}</div>
            <div className="lab">Зафатени</div>
          </div>
        </div>
      </section>

      <div className="qb-new-bar">
        {staff.line}
        {readOnly ? null : (
          <button type="button" className="btn btn-gold qb-new-btn" onClick={() => setWizardOpen(true)}>
            <Icon name="plus" size="sm" /> Нова резервација
          </button>
        )}
      </div>
      {staff.dialog}
      {notice ? (
        <p role="status" className="qb-notice">
          <Icon name="check" size="sm" /> {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" style={{ color: "var(--bad)", margin: 0 }}>
          {error}
        </p>
      ) : null}
      {loadError ? (
        <p role="alert" className="qb-load-error" style={{ color: "var(--bad)", margin: 0 }}>
          {loadError}{" "}
          <button type="button" className="btn btn-ghost" onClick={() => setRefreshTick((n) => n + 1)}>
            Обиди се повторно
          </button>
        </p>
      ) : null}
      {wizardOpen && !readOnly ? (
        <ReservationWizard venueId={venueId} rooms={activeRooms} logoUrl={logoUrl} onCreated={handleCreated} onClose={() => setWizardOpen(false)} />
      ) : null}

      <section className="panel qb-day">
        <div className="panel-h">
          <h2 className="panel-t">
            <Icon name="book" size="sm" /> Резервации за {formatVenueDatePadded(date)}
          </h2>
          <div className="qb-day-nav">
            <button type="button" className="sq" aria-label="Претходен ден" onClick={() => setDate((d) => addDaysToIso(d, -1))}>
              <Icon name="left" size="sm" />
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setDate(today)}>
              Денес
            </button>
            <button type="button" className="sq" aria-label="Следен ден" onClick={() => setDate((d) => addDaysToIso(d, 1))}>
              <Icon name="right" size="sm" />
            </button>
          </div>
          <div className="seg">
            <button type="button" aria-pressed={listRoomFilter === "all"} onClick={() => setListRoomFilter("all")}>
              Сите простории
            </button>
            {activeRooms.map((r) => (
              <button
                key={r.id}
                type="button"
                aria-pressed={listRoomFilter === r.id}
                aria-label={`Прикажи резервации за: ${r.name}`}
                onClick={() => setListRoomFilter(r.id)}
              >
                {r.name}
              </button>
            ))}
          </div>
          <input
            className="fld"
            type="search"
            placeholder="Име, телефон, датум или сала"
            aria-label="Пребарај резервации"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <span className="count">{countOf(activeDayReservations.length, "резервација", "резервации")}</span>
        </div>

        {trimmedSearch ? (
          <ReservationSearchResults result={shownSearch} error={searchError} rooms={rooms} onPick={jumpToHit} />
        ) : activeDayReservations.length === 0 ? (
          <div className="empty" style={{ padding: "24px 20px" }}>
            <b>Нема резервации</b>
            Нема резервации за {formatVenueDatePadded(date)} што одговараат на филтрите.
          </div>
        ) : (
          <div className="qb-slot-table">
            <div className="qb-slot-row qb-slot-head">
              <span>Време</span>
              <span>Име на клиент</span>
              <span>Телефон</span>
              <span>Сала</span>
              <span>Гости</span>
              <span>Келнер</span>
              <span>Статус</span>
              <span></span>
            </div>
            {dayPage.visible.map(renderRow)}
          </div>
        )}
        {trimmedSearch ? null : dayPage.showMore}
        {!trimmedSearch && pastDayReservations.length > 0 ? (
          <>
            <div className="qb-past-h">
              <button type="button" className="cl-done-toggle" aria-expanded={showPast} onClick={() => setShowPast((v) => !v)}>
                <Icon name="down" size="sm" className={showPast ? "cl-caret open" : "cl-caret"} />
                <span>Откажани / завршени ({pastDayReservations.length})</span>
              </button>
            </div>
            {showPast ? <div className="qb-slot-table qb-past">{pastDayReservations.map(renderRow)}</div> : null}
          </>
        ) : null}
      </section>
    </div>
  );
}

/** Every reservation matching the search, over all dates; picking one opens its day. */
function ReservationSearchResults({
  result,
  error,
  rooms,
  onPick,
}: {
  result: SearchResult<ReservationSearchHit> | null;
  error: string | null;
  rooms: RoomWithSeatTotal[];
  onPick: (hit: ReservationSearchHit) => void;
}) {
  if (error) {
    return (
      <p role="alert" className="empty" style={{ color: "var(--bad)", padding: "24px 20px" }}>
        {error}
      </p>
    );
  }
  if (!result) return <div className="empty" style={{ padding: "24px 20px" }}>Се пребарува...</div>;
  if (result.hits.length === 0) {
    return (
      <div className="empty" style={{ padding: "24px 20px" }}>
        <b>Нема резервации</b>
        Ништо не одговара на пребарувањето.
      </div>
    );
  }
  return (
    <div className="qb-slot-table qb-search-results" aria-label="Резултати од пребарувањето">
      <div className="qb-slot-row qb-slot-head">
        <span>Датум</span>
        <span>Име на клиент</span>
        <span>Телефон</span>
        <span>Сала</span>
        <span>Гости</span>
        <span>Време</span>
        <span>Статус</span>
        <span></span>
      </div>
      {result.hits.map((hit) => {
        const status = RESERVATION_STATUS_META[hit.status];
        return (
          <div className="qb-slot-row" key={hit.id}>
            {/* Phones show only this line (the cells below are desktop columns). */}
            <button type="button" className="qb-rp-head" onClick={() => onPick(hit)}>
              <span className="qb-rp-time">{formatVenueDatePadded(hit.date).slice(0, 5)}</span>
              <span className="qb-rp-main">
                <b>{hit.guest_name}</b>
                <span>
                  {[
                    formatVenueDatePadded(hit.date),
                    hit.start_time.slice(0, 5),
                    rooms.find((r) => r.id === hit.room_id)?.name,
                    `${hit.party_size} ${hit.party_size === 1 ? "гостин" : "гости"}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className={`pill ${status.pill}`}>{status.label}</span>
            </button>
            <span>{formatVenueDatePadded(hit.date)}</span>
            <span>
              <b>{hit.guest_name}</b>
              {hit.event_id ? <span className="pill p-info" style={{ marginLeft: 6 }}>Мини настан</span> : null}
            </span>
            <span>{hit.phone}</span>
            <span>{rooms.find((r) => r.id === hit.room_id)?.name ?? "—"}</span>
            <span>{hit.party_size}</span>
            <span>{hit.start_time.slice(0, 5)}</span>
            <span className={`pill ${status.pill}`}>{status.label}</span>
            <span className="qb-row-actions" style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-ghost"
                aria-label={`Отвори го денот ${formatVenueDatePadded(hit.date)}: ${hit.guest_name}`}
                onClick={() => onPick(hit)}
              >
                Отвори го денот
              </button>
            </span>
          </div>
        );
      })}
      {result.limited ? (
        <p className="muted" style={{ padding: "10px 20px", margin: 0 }}>
          Прикажани се првите 50 — внесете повеќе за попрецизно пребарување.
        </p>
      ) : null}
    </div>
  );
}
