"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LazyEventEditForm, preloadEventEditForm, usePreloadEventEditForm } from "./lazyEventEditForm";
import { useEventPrivateDetails } from "./useEventPrivateDetails";
import { ChangeMark } from "./ChangeMark";
import { Icon } from "@/components/venue/shell/Icon";
import { Modal } from "./Modal";
import { MenuDetailModal } from "./MenuDetailModal";
import type { EventDetail } from "@/lib/venue/events";
import { countOf } from "@/lib/plural";
import { STATUS_META, TYPE_META, eventTypeLabel, formatTimeRange } from "@/lib/venue/event-display";
import type { Room } from "@/lib/venue/rooms";
import type { MenuItem, MenuTemplate } from "@/lib/venue/menus";
import { addDaysToIso, formatVenueDatePadded } from "@/lib/date";
import { continuationsByDate } from "@/lib/venue/calendar-lanes";
import type { EventCounts, EventListView } from "@/lib/venue/event-windows";
import type { EventSearchHit, SearchResult } from "@/lib/venue/venue-search";
import { fetchEventById, fetchEventCounts, fetchEventsInRange, fetchEventsPage, searchEventsViaApi } from "@/lib/venue/event-lists-client";
import { useVenueToday } from "@/components/venue/shell/useVenueToday";
import { hasEventEnded } from "@/lib/venue/event-end";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";

type Filter = EventListView;

// Decision 1: the list loads by view and page (never "every event"):
// Претстојни from today on, nearest first; Поминати newest first.
const FILTERS: { key: Filter; label: string }[] = [
  { key: "upcoming", label: "Претстојни" },
  { key: "today", label: "Денес" },
  { key: "week", label: "Оваа недела" },
  { key: "month", label: "Овој месец" },
  { key: "past", label: "Поминати" },
];

/** Which count on the chip belongs to which view. */
const COUNT_OF: Record<Filter, keyof EventCounts> = {
  upcoming: "upcoming_list",
  today: "today_list",
  week: "week_list",
  month: "month_list",
  past: "past_list",
};

const LIST_ERROR = "Настаните не можеа да се вчитаат.";
const SEARCH_ERROR = "Пребарувањето не успеа. Обидете се повторно.";

const MK_MONTHS = [
  "Јануари", "Февруари", "Март", "Април", "Мај", "Јуни",
  "Јули", "Август", "Септември", "Октомври", "Ноември", "Декември",
];
const MK_DAYS = ["Недела", "Понеделник", "Вторник", "Среда", "Четврток", "Петок", "Сабота"];

/** ISO date (YYYY-MM-DD) formatted as "12 Септември 2026". */
function formatDate(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  return `${d.getDate()} ${MK_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
/** "23 Ное 2026", or "23 Ное" within the current year (phone event rows). */
function formatShortDate(iso: string, today: string) {
  const d = new Date(`${iso}T00:00:00`);
  const day = `${d.getDate()} ${MK_MONTHS[d.getMonth()].slice(0, 3)}`;
  return iso.slice(0, 4) === today.slice(0, 4) ? day : `${day} ${d.getFullYear()}`;
}
function weekdayName(iso: string) {
  return MK_DAYS[new Date(`${iso}T00:00:00`).getDay()];
}

// Intl's mk-MK thousands-separator formatting differs between Node (SSR) and
// the browser (client render), which trips a hydration mismatch — so this
// formats manually instead of via toLocaleString.
function formatCount(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Neutral placeholder artwork for events with no showcase photo. */
function EventThumb() {
  return (
    <svg viewBox="0 0 150 104" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width="150" height="104" fill="#F3EDE3" />
      <rect y="66" width="150" height="38" fill="#FBF8F3" />
      <path d="M0 66h150" stroke="#E3D8C6" strokeWidth="1.5" />
      <circle cx="74" cy="40" r="20" fill="#E8DCC6" />
      <circle cx="62" cy="34" r="8" fill="#FCF7EC" />
      <circle cx="86" cy="36" r="7" fill="#F7ECD6" />
      <circle cx="74" cy="26" r="7.5" fill="#FDFAF3" />
      <circle cx="66" cy="47" r="6.5" fill="#F1E3C9" />
      <circle cx="84" cy="48" r="6" fill="#FBF3E3" />
      <rect x="70" y="58" width="8" height="12" fill="#DFCFAF" />
    </svg>
  );
}

export function EventsClient({
  venueId,
  initialEvents,
  initialHasMore = false,
  initialCounts = null,
  initialOpenEvent = null,
  rooms,
  menuTemplates,
  initialFilter,
  initialEventId,
}: {
  venueId: string;
  /** The first page of `initialFilter`'s view. */
  initialEvents: EventDetail[];
  initialHasMore?: boolean;
  initialCounts?: EventCounts | null;
  /** `?event=<id>` when that event isn't on the first page. */
  initialOpenEvent?: EventDetail | null;
  rooms: Room[];
  menuTemplates: (MenuTemplate & { items: MenuItem[] })[];
  initialFilter: Filter;
  /** `?event=<id>` (e.g. from Известувања) opens that event. */
  initialEventId?: string;
}) {
  usePreloadEventEditForm();
  const { token } = useManagerElevation();
  const venueReadOnly = useReadOnly();
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [events, setEvents] = useState(initialEvents);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [counts, setCounts] = useState<EventCounts | null>(initialCounts);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<(SearchResult<EventSearchHit> & { q: string }) | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  // The open event is looked up by id so a refresh() (after Видено, a save…)
  // reaches the open form instead of leaving it on a stale snapshot. An event
  // opened from search or a link may not be on the loaded pages: it is kept
  // in `opened` instead.
  const [editingId, setEditingId] = useState<string | null>(() =>
    initialEvents.some((e) => e.id === initialEventId) || initialOpenEvent?.id === initialEventId ? (initialEventId ?? null) : null,
  );
  const [opened, setOpened] = useState<EventDetail | null>(initialOpenEvent);
  const editing = events.find((e) => e.id === editingId) ?? (opened && opened.id === editingId ? opened : null);
  const [viewingMenuFor, setViewingMenuFor] = useState<EventDetail | null>(null);
  // Contacts and money arrive only while a manager is logged in (0117), and
  // only for the event that is open.
  const privateDetails = useEventPrivateDetails(editingId ? [editingId] : []);

  // Decision 8: Skopje's date, moving on at midnight and when the tab returns.
  const today = useVenueToday();
  // Security review finding: Настани opened every event fully editable
  // regardless of date — only Клиенти computed this. Server-side write
  // paths now refuse past-event edits either way, but the UI should match
  // rather than let staff fill out a form only to have it rejected.
  // Decision 4: "past" is after the event's END (a party running to 03:00
  // is still open at 01:00); `today` keeps this fresh across midnight.
  const isEditingPast = editing ? today >= editing.event_date && hasEventEnded(editing) : false;

  // A newer request wins: switching views quickly never shows the older answer.
  const listRequest = useRef(0);
  const loadView = useCallback(async (view: Filter) => {
    const id = ++listRequest.current;
    setLoadingList(true);
    setListError(null);
    try {
      const page = await fetchEventsPage(view, 0);
      if (id !== listRequest.current) return;
      setEvents(page.events);
      setHasMore(page.hasMore);
    } catch {
      if (id === listRequest.current) setListError(LIST_ERROR);
    } finally {
      if (id === listRequest.current) setLoadingList(false);
    }
  }, []);

  async function loadMore() {
    const id = ++listRequest.current;
    setLoadingList(true);
    setListError(null);
    try {
      const page = await fetchEventsPage(filter, events.length);
      if (id !== listRequest.current) return;
      setEvents((prev) => {
        // An event added meanwhile shifts the pages by one: never list it twice.
        const seen = new Set(prev.map((e) => e.id));
        return [...prev, ...page.events.filter((e) => !seen.has(e.id))];
      });
      setHasMore(page.hasMore);
    } catch {
      if (id === listRequest.current) setListError(LIST_ERROR);
    } finally {
      if (id === listRequest.current) setLoadingList(false);
    }
  }

  const reloadCounts = useCallback(() => {
    fetchEventCounts()
      .then(setCounts)
      .catch(() => {});
  }, []);

  // No counts from the page (they failed there): ask once.
  const askedCounts = useRef(initialCounts !== null);
  useEffect(() => {
    if (askedCounts.current) return;
    askedCounts.current = true;
    reloadCounts();
  }, [reloadCounts]);

  // Денес also lists yesterday's events that run past midnight into today
  // ("продолжува од вчера"), like the calendar (lib/venue/calendar-lanes.ts).
  const [continued, setContinued] = useState<EventDetail[]>([]);
  useEffect(() => {
    if (filter !== "today") {
      setContinued([]);
      return;
    }
    const controller = new AbortController();
    const yesterday = addDaysToIso(today, -1);
    fetchEventsInRange(yesterday, yesterday, controller.signal)
      .then((list) => setContinued((continuationsByDate(list).get(today) ?? []).filter((e) => e.status !== "cancelled")))
      .catch(() => {});
    return () => controller.abort();
  }, [filter, today]);
  const continuedIds = new Set(continued.map((e) => e.id));
  const shownEvents = filter === "today" ? [...continued.filter((c) => !events.some((e) => e.id === c.id)), ...events] : events;

  // A new day: what is "upcoming", "today" and "past" moved, so reload.
  const loadedFor = useRef(today);
  useEffect(() => {
    if (loadedFor.current === today) return;
    loadedFor.current = today;
    void loadView(filter);
    reloadCounts();
  }, [today, filter, loadView, reloadCounts]);

  function chooseFilter(key: Filter) {
    if (key === filter) return;
    setFilter(key);
    void loadView(key);
  }

  // Decision 7: the search box asks the database (every date), once typing pauses.
  const trimmedQuery = query.trim();
  useEffect(() => {
    if (!trimmedQuery) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchEventsViaApi(trimmedQuery, token, controller.signal)
        .then((result) => {
          setSearch({ ...result, q: trimmedQuery });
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
  }, [trimmedQuery, token]);
  const searchResult = search && search.q === trimmedQuery ? search : null;

  async function openEvent(id: string) {
    if (events.some((e) => e.id === id) || opened?.id === id) {
      setEditingId(id);
      return;
    }
    try {
      const event = await fetchEventById(id);
      if (!event) return;
      setOpened(event);
      setEditingId(id);
    } catch {
      setSearchError(LIST_ERROR);
    }
  }

  // After a save: the open event again (gone when it was deleted), and the counts.
  async function refresh() {
    privateDetails.reload();
    reloadCounts();
    const id = editingId;
    if (!id) return;
    let fresh: EventDetail | null;
    try {
      fresh = await fetchEventById(id);
    } catch {
      return;
    }
    if (!fresh) {
      setEvents((prev) => prev.filter((e) => e.id !== id));
      setSearch((prev) => (prev ? { ...prev, hits: prev.hits.filter((h) => h.id !== id) } : prev));
      setOpened((o) => (o?.id === id ? null : o));
      return;
    }
    const updated = fresh;
    setEvents((prev) => prev.map((e) => (e.id === id ? updated : e)));
    // The same event in the search results: every shown field follows (a new date, name, status, hall, marks).
    const hit: EventSearchHit = {
      id,
      couple_names: updated.couple_names,
      event_date: updated.event_date,
      start_time: updated.start_time,
      end_time: updated.end_time,
      status: updated.status,
      event_type: updated.event_type,
      event_type_label: updated.event_type_label ?? null,
      room_ids: updated.room_ids,
      unseenSections: updated.unseenSections,
    };
    setSearch((prev) => (prev ? { ...prev, hits: prev.hits.map((h) => (h.id === id ? { ...h, ...hit } : h)) } : prev));
    setOpened((o) => (o?.id === id ? updated : o));
  }

  const total = counts ? counts[COUNT_OF[filter]] : null;
  const awaitingPrivate = Boolean(token) && !privateDetails.loaded && !privateDetails.failed;

  return (
    <div className="wrap evp" onPointerOver={preloadEventEditForm} onFocus={preloadEventEditForm}>
      <section className="tiles tiles-compact" aria-label="Преглед">
        <div className="tile evp-desk">
          <span className="badge"><Icon name="cal" size="lg" /></span>
          <div>
            <div className="num">{counts ? counts.total : "-"}</div>
            <div className="lab">Вкупно настани<span>Во сите статуси</span></div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="party" size="lg" /></span>
          <div>
            <div className="num">{counts ? counts.upcoming_active : "-"}</div>
            <div className="lab">Претстојни<span>идни настани</span></div>
          </div>
        </div>
        <div className="tile evp-desk">
          <span className="badge"><Icon name="check" size="lg" /></span>
          <div>
            <div className="num">{counts ? counts.today_active : "-"}</div>
            <div className="lab">Денес<span>настани денес</span></div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="clock" size="lg" /></span>
          <div>
            <div className="num">{counts ? counts.month_active : "-"}</div>
            <div className="lab">Овој месец<span>до крајот на месецот</span></div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="users" size="lg" /></span>
          <div>
            <div className="num">{counts ? formatCount(counts.guests_active) : "-"}</div>
            <div className="lab">Вкупно гости<span>во сите настани</span></div>
          </div>
        </div>
      </section>

      <div className="bar ev-bar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div className="chips" role="group" aria-label="Филтри" style={{ display: "flex", flexWrap: "wrap", gap: 6, flex: "1 1 auto", minWidth: 0 }}>
          {FILTERS.map((f) => (
            <button
              key={f.key}
              className="chip tf-chip"
              type="button"
              style={{ flex: "none", whiteSpace: "nowrap", paddingInline: 12 }}
              aria-pressed={!trimmedQuery && filter === f.key}
              onClick={() => {
                setQuery("");
                chooseFilter(f.key);
              }}
            >
              {f.label} {counts ? <span className="tf-count">{counts[COUNT_OF[f.key]]}</span> : null}
            </button>
          ))}
        </div>
        <div className="ev-bar-end">
          <div className="search">
            <Icon name="search" size="sm" />
            <input
              type="search"
              placeholder="Барај настан..."
              aria-label="Пребарај настан"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {venueReadOnly ? null : (
            <Link className="btn btn-gold ev-add-btn" href="/venue/events/new">
              <Icon name="plus" />
              Додади настан
            </Link>
          )}
        </div>
      </div>

      {trimmedQuery ? (
        <EventSearchResults
          result={searchResult}
          error={searchError}
          rooms={rooms}
          onOpen={(id) => void openEvent(id)}
        />
      ) : (
      <section className="panel ev-list">
        <div className="scroll">
          <div className="grid">
            <div className="row head" style={{ gridTemplateColumns: "minmax(330px, 1.55fr) minmax(190px, 0.85fr) minmax(215px, 0.95fr) 150px" }}>
              <div>Настан</div>
              <div>Датум и време</div>
              <div>Детали</div>
              <div>Статус</div>
            </div>

            {shownEvents.map((event) => {
              const isContinued = continuedIds.has(event.id);
              const status = STATUS_META[event.status];
              const type = { ...TYPE_META[event.event_type], label: eventTypeLabel(event) };
              const timeRange = formatTimeRange(event.start_time, event.end_time);
              const menuName = event.menus.map((m) => m.name).join(", ");
              const hasMenuDetail = event.menus.length > 0;
              const roomNames = event.room_ids
                .map((id) => rooms.find((r) => r.id === id)?.name)
                .filter(Boolean)
                .join(", ");

              return (
                // The whole row opens the event for a pointer; for the keyboard and
                // screen readers the button is the name (a button cannot hold the
                // menu's own button).
                <div
                  className="row ev"
                  key={event.id}
                  onClick={() => setEditingId(event.id)}
                  style={{
                    gridTemplateColumns: "minmax(330px, 1.55fr) minmax(190px, 0.85fr) minmax(215px, 0.95fr) 150px",
                    textAlign: "left",
                    cursor: "pointer",
                    background: "none",
                    border: 0,
                  }}
                >
                  <div className="ev-name">
                    <div className="thumb"><EventThumb /></div>
                    <div style={{ minWidth: 0 }}>
                      <div className="ttl">
                        <button
                          type="button"
                          className="ev-open"
                          aria-label={`Отвори ${event.couple_names}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingId(event.id);
                          }}
                        >
                          {event.couple_names}
                          <ChangeMark sections={event.unseenSections} />
                          {event.unseenSections.includes("menu_numbers") ? <span className="ev-hint">Нови бројки</span> : null}
                        </button>
                      </div>
                      <div className="kind">{type.label}</div>
                      <div className="evp-mline">
                        {[
                          formatShortDate(event.event_date, today),
                          isContinued ? "продолжува од вчера" : null,
                          event.guest_count_estimate != null ? `${countOf(event.guest_count_estimate, "гостин", "гости")}` : null,
                          roomNames || null,
                          type.label,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                      {event.guest_count_estimate != null ? (
                        <div className="guests">
                          <Icon name="users" size="sm" />
                          {countOf(event.guest_count_estimate, "гостин", "гости")}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="lines">
                    <div>
                      <Icon name="cal" size="sm" />
                      {formatDate(event.event_date)}
                    </div>
                    <div className="sub">
                      {weekdayName(event.event_date)}
                      {timeRange ? ` · ${timeRange}` : ""}
                    </div>
                    {isContinued ? <div className="sub">продолжува од вчера · до {event.end_time?.slice(0, 5)}</div> : null}
                  </div>

                  <div className="lines">
                    <div>
                      <Icon name="pin" size="sm" />
                      {roomNames || "Без простории"}
                    </div>
                    <div>
                      <Icon name="menu" size="sm" />
                      {hasMenuDetail ? (
                        <button
                          type="button"
                          className="ev-menu-link"
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewingMenuFor(event);
                          }}
                        >
                          {menuName}
                        </button>
                      ) : (
                        "Без мени"
                      )}
                    </div>
                    {event.seatedCount > 0 ? (
                      <div>
                        <Icon name="seats" size="sm" />
                        {event.seatedCount} поставени места
                      </div>
                    ) : null}
                  </div>

                  <div>
                    <span className={`pill ${status.pill}`}>{status.label}</span>
                  </div>
                </div>
              );
            })}

            {hasMore ? (
              <div className="show-more">
                <span>
                  {events.length}
                  {total !== null ? ` од ${total}` : ""}
                </span>
                <button type="button" disabled={loadingList} onClick={() => void loadMore()}>
                  {loadingList ? "Се вчитува..." : "Прикажи повеќе"}
                  <Icon name="down" size="sm" />
                </button>
              </div>
            ) : null}

            {listError ? (
              <div className="empty" role="alert">
                {listError}{" "}
                <button type="button" className="btn btn-ghost" onClick={() => void (events.length > 0 && hasMore ? loadMore() : loadView(filter))}>
                  Обиди се повторно
                </button>
              </div>
            ) : shownEvents.length === 0 && !loadingList ? (
              <div className="empty">
                <b>Нема настани</b>
                Нема настани што одговараат на избраниот филтер.
              </div>
            ) : null}
          </div>
        </div>

        <div className="foot">
          <div className="count">
            Прикажани {shownEvents.length}
            {total !== null ? ` од ${total}` : ""} настани
          </div>
        </div>
      </section>
      )}

      {editing ? (
        <Modal title={editing.couple_names} onClose={() => setEditingId(null)} hideHeader={!awaitingPrivate}>
          {awaitingPrivate ? (
            // A manager's form waits for the contacts and money: shown before
            // them, it remounted when they arrived and dropped whatever had
            // been clicked or typed in between.
            <p className="ev-hint" role="status">Се вчитува...</p>
          ) : (
          <LazyEventEditForm
            // Remounts when the manager-only details are dropped (the manager
            // login ended) or come back, so the fields start from the right values.
            key={`${editing.id}:${privateDetails.loaded}`}
            event={privateDetails.withPrivate(editing)}
            venueId={venueId}
            privateLoaded={privateDetails.loaded}
            privateFailed={privateDetails.failed}
            onRetryPrivate={privateDetails.reload}
            rooms={rooms}
            menuTemplates={menuTemplates}
            onClose={() => setEditingId(null)}
            onChanged={() => {
              void refresh();
            }}
            readOnly={isEditingPast}
          />
          )}
        </Modal>
      ) : null}

      {viewingMenuFor ? (
        <MenuDetailModal
          title={viewingMenuFor.menus.map((m) => m.name).join(", ") || "Мени"}
          groups={viewingMenuFor.menus.map((m) => ({
            id: m.id,
            title: m.name,
            items: menuTemplates.find((t) => t.id === m.id)?.items ?? m.items,
          }))}
          onClose={() => setViewingMenuFor(null)}
        />
      ) : null}
    </div>
  );
}

/** The search box's answer: every matching event over all dates (decision 7). */
function EventSearchResults({
  result,
  error,
  rooms,
  onOpen,
}: {
  result: SearchResult<EventSearchHit> | null;
  error: string | null;
  rooms: Room[];
  onOpen: (id: string) => void;
}) {
  const columns = "minmax(260px, 1.4fr) minmax(190px, 0.9fr) minmax(160px, 0.8fr) 150px";
  return (
    <section className="panel ev-list" aria-label="Резултати од пребарувањето">
      <div className="scroll">
        <div className="grid">
          <div className="row head" style={{ gridTemplateColumns: columns }}>
            <div>Настан</div>
            <div>Датум и време</div>
            <div>Сала</div>
            <div>Статус</div>
          </div>
          {result?.hits.map((hit) => {
            const status = STATUS_META[hit.status];
            const timeRange = formatTimeRange(hit.start_time, hit.end_time);
            const roomNames = hit.room_ids
              .map((id) => rooms.find((r) => r.id === id)?.name)
              .filter(Boolean)
              .join(", ");
            return (
              <button
                type="button"
                className="row ev"
                key={hit.id}
                onClick={() => onOpen(hit.id)}
                aria-label={`Отвори ${hit.couple_names}`}
                style={{ gridTemplateColumns: columns, textAlign: "left", cursor: "pointer", background: "none", border: 0 }}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="ttl" style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    {hit.couple_names}
                    <ChangeMark sections={hit.unseenSections} />
                    {hit.unseenSections.includes("menu_numbers") ? <span className="ev-hint">Нови бројки</span> : null}
                  </div>
                  <div className="kind">{eventTypeLabel(hit)}</div>
                  <div className="evp-mline">
                    {[formatVenueDatePadded(hit.event_date), timeRange, roomNames || null].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className="lines">
                  <div>
                    <Icon name="cal" size="sm" />
                    {formatVenueDatePadded(hit.event_date)}
                  </div>
                  <div className="sub">
                    {weekdayName(hit.event_date)}
                    {timeRange ? ` · ${timeRange}` : ""}
                  </div>
                </div>
                <div className="lines">
                  <div>
                    <Icon name="pin" size="sm" />
                    {roomNames || "Без простории"}
                  </div>
                </div>
                <div>
                  <span className={`pill ${status.pill}`}>{status.label}</span>
                </div>
              </button>
            );
          })}
          {error ? (
            <div className="empty" role="alert">{error}</div>
          ) : !result ? (
            <div className="empty">Се пребарува...</div>
          ) : result.hits.length === 0 ? (
            <div className="empty">
              <b>Нема настани</b>
              Ништо не одговара на пребарувањето.
            </div>
          ) : null}
        </div>
      </div>
      {result && (result.limited || result.phoneSkipped) ? (
        <div className="foot">
          <div className="count">
            {result.limited ? "Прикажани се првите 50 - внесете повеќе за попрецизно пребарување. " : ""}
            {result.phoneSkipped ? "Телефонот на парот се пребарува само со најава како менаџер." : ""}
          </div>
        </div>
      ) : null}
    </section>
  );
}
