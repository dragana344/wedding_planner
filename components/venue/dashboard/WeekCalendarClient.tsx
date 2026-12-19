"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";
import { STATUS_META, TYPE_META, eventTypeLabel, formatTime, formatTimeRange } from "@/lib/venue/event-display";
import { countOf } from "@/lib/plural";
import { ChangeMark } from "./ChangeMark";
import { DayDots } from "./DayDots";
import { assignLanes, continuationsByDate } from "@/lib/venue/calendar-lanes";
import { NO_ROOM_COLOR, eventRoomColor, roomColor } from "@/lib/venue/calendar-colors";
import type { EventDetail, EventStatus, EventType } from "@/lib/venue/events";
import type { RoomWithSeatTotal } from "@/lib/venue/rooms";
import { addDaysToIso, localIsoDate, nowLocalIn } from "@/lib/date";
import { useVenueToday } from "@/components/venue/shell/useVenueToday";
import { monthRange, monthsCovering } from "@/lib/venue/event-windows";
import { fetchEventsInRange } from "@/lib/venue/event-lists-client";

type ViewMode = "day" | "week" | "month";

const MK_MONTHS = [
  "Јануари", "Февруари", "Март", "Април", "Мај", "Јуни",
  "Јули", "Август", "Септември", "Октомври", "Ноември", "Декември",
];
const MK_DAYS_SHORT = ["Пон", "Вто", "Сре", "Чет", "Пет", "Саб", "Нед"];
const MK_DAYS_LONG = ["Понеделник", "Вторник", "Среда", "Четврток", "Петок", "Сабота", "Недела"];

// The grid renders this hour range — a full 24-row grid would mostly be
// empty, unscrollable dead space on a dashboard-style page. It only grows
// when a shown event starts earlier or ends later (gridHours). The window
// deliberately runs past midnight (HOUR_END > 24): an event that starts in
// the evening and ends after midnight (e.g. 19:00–02:00) still belongs
// entirely to the day it started on, not a continuation into the next
// day's own column — see toGridMinutes below.
const HOUR_START = 7;
const HOUR_END = 27; // 03:00 the next calendar day, still this column
const ROW_HEIGHT = 44;

/** "2027-06-12" as a local Date at midnight (the grid's day arithmetic is local). */
function dateOfIso(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDays(d: Date, n: number) {
  const next = new Date(d);
  next.setDate(next.getDate() + n);
  return next;
}
function startOfWeek(d: Date) {
  const day = (d.getDay() + 6) % 7; // Monday-first
  return addDays(d, -day);
}
function timeToMinutes(t: string) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
/** An event's [start, end) in minutes from its own day's 00:00; an end at or
 * before the start is the next day's. No times → a one-hour block at the top. */
function eventMinutes(ev: EventDetail): { start: number; end: number } {
  const start = ev.start_time ? timeToMinutes(ev.start_time) : HOUR_START * 60;
  if (!ev.end_time) return { start, end: start + 60 };
  const end = timeToMinutes(ev.end_time);
  return { start, end: end > start ? end : end + 24 * 60 };
}

/** The hours the grid shows: the usual window, wider when an event starts before it or ends after it. */
function gridHours(events: EventDetail[]): { from: number; to: number } {
  let from = HOUR_START;
  let to = HOUR_END;
  for (const ev of events) {
    const { start, end } = eventMinutes(ev);
    from = Math.min(from, Math.floor(start / 60));
    to = Math.max(to, Math.ceil(end / 60));
  }
  return { from, to };
}

/** "14 – 20 Декември 2026"; a week over two months or years names both: "28 Декември 2026 – 3 Јануари 2027". */
function weekLabel(start: Date): string {
  const end = addDays(start, 6);
  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  const from = `${start.getDate()}${sameMonth ? "" : ` ${MK_MONTHS[start.getMonth()]}`}${sameYear ? "" : ` ${start.getFullYear()}`}`;
  return `${from} – ${end.getDate()} ${MK_MONTHS[end.getMonth()]} ${end.getFullYear()}`;
}

function buildMonthCells(year: number, month: number): (number | null)[] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => i + 1),
  ];
}

export function WeekCalendarClient({
  rooms,
  events: initialEvents,
  loadedRange,
  upcoming,
  totalCapacity,
}: {
  rooms: RoomWithSeatTotal[];
  /** Every event on the days of `loadedRange` (or, without it, all the calendar will show). */
  events: EventDetail[];
  /** Decision 1: the page loads the days around today; other months are fetched as they come into view. */
  loadedRange?: { from: string; to: string };
  /** The next events from today on, for "Претстојни настани" (else taken from `events`). */
  upcoming?: EventDetail[];
  totalCapacity: number;
}) {
  // Decision 8: Skopje's today (not the device clock); it moves on at
  // midnight and when the tab comes back, and a view left on today follows.
  const todayKey = useVenueToday();
  const today = useMemo(() => dateOfIso(todayKey), [todayKey]);
  const venueReadOnly = useReadOnly();
  const [viewMode, setViewMode] = useState<ViewMode>("week");
  // A week's seven columns don't fit a phone: there the planner opens on
  // today's day view (the Недела/Месец buttons still switch).
  useEffect(() => {
    if (window.matchMedia?.("(max-width: 640px)").matches) setViewMode("day");
  }, []);
  // Phones (≤900px): the day/week views become a list instead of an hour
  // grid, filters fold behind "Филтри", and the side widgets step aside.
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.("(max-width: 900px)");
    if (!mq) return;
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [anchor, setAnchor] = useState(today);
  const [miniCalMonth, setMiniCalMonth] = useState(today);
  const [seenToday, setSeenToday] = useState(todayKey);
  if (seenToday !== todayKey) {
    setSeenToday(todayKey);
    if (localIsoDate(anchor) === seenToday) {
      setAnchor(today);
      setMiniCalMonth(today);
    }
  }
  const [roomFilter, setRoomFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState<"all" | EventType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | EventStatus>("all");

  // Months fetched since the page loaded ("YYYY-MM" → its events).
  const [fetchedMonths, setFetchedMonths] = useState<Map<string, EventDetail[]>>(() => new Map());
  const events = useMemo(() => {
    const byId = new Map(initialEvents.map((ev) => [ev.id, ev]));
    for (const list of fetchedMonths.values()) for (const ev of list) byId.set(ev.id, ev);
    return [...byId.values()].sort(
      (a, b) => a.event_date.localeCompare(b.event_date) || (a.start_time ?? "99").localeCompare(b.start_time ?? "99"),
    );
  }, [initialEvents, fetchedMonths]);

  const filteredEvents = useMemo(
    () =>
      events.filter(
        (ev) =>
          (roomFilter === "all" || ev.room_ids.includes(roomFilter)) &&
          (typeFilter === "all" || ev.event_type === typeFilter) &&
          (statusFilter === "all" || ev.status === statusFilter)
      ),
    [events, roomFilter, typeFilter, statusFilter]
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, EventDetail[]>();
    for (const ev of filteredEvents) {
      map.set(ev.event_date, [...(map.get(ev.event_date) ?? []), ev]);
    }
    return map;
  }, [filteredEvents]);
  // Events past midnight also show on the next day, as "продолжува"
  // (the months loaded around the view include the day before it).
  const continuedByDate = useMemo(() => continuationsByDate(filteredEvents), [filteredEvents]);

  const weekStart = startOfWeek(anchor);
  const daysInView = viewMode === "day" ? [anchor] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  // The month view shows miniCalMonth (the grid and the small calendar's own
  // arrows both move it), so its header and its counts follow that month.
  const rangeStartIso =
    viewMode === "month" ? localIsoDate(new Date(miniCalMonth.getFullYear(), miniCalMonth.getMonth(), 1)) : localIsoDate(daysInView[0]);
  const rangeEndIso =
    viewMode === "month"
      ? localIsoDate(new Date(miniCalMonth.getFullYear(), miniCalMonth.getMonth() + 1, 0))
      : localIsoDate(daysInView[daysInView.length - 1]);

  // Load the months the view (with a week's margin) and the small calendar
  // show, unless the page already brought them; refetched as the range moves.
  const miniMonthKey = localIsoDate(miniCalMonth).slice(0, 7);
  const neededKey = loadedRange
    ? [...new Set([...monthsCovering(addDaysToIso(rangeStartIso, -7), addDaysToIso(rangeEndIso, 7)), miniMonthKey])]
        .filter((month) => {
          const { from, to } = monthRange(month);
          return from < loadedRange.from || to > loadedRange.to;
        })
        .join(",")
    : "";
  useEffect(() => {
    if (!neededKey) return;
    const controller = new AbortController();
    for (const month of neededKey.split(",")) {
      const { from, to } = monthRange(month);
      fetchEventsInRange(from, to, controller.signal)
        .then((list) => setFetchedMonths((prev) => new Map(prev).set(month, list)))
        // A month that failed stays empty; moving away and back asks again.
        .catch(() => {});
    }
    return () => controller.abort();
  }, [neededKey]);

  const rangeLabel =
    viewMode === "day"
      ? `${MK_DAYS_LONG[(anchor.getDay() + 6) % 7]}, ${anchor.getDate()} ${MK_MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`
      : viewMode === "week"
        ? weekLabel(weekStart)
        : `${MK_MONTHS[miniCalMonth.getMonth()]} ${miniCalMonth.getFullYear()}`;

  function step(dir: 1 | -1) {
    if (viewMode === "day") setAnchor((d) => addDays(d, dir));
    else if (viewMode === "week") setAnchor((d) => addDays(d, dir * 7));
    else {
      const next = new Date(miniCalMonth.getFullYear(), miniCalMonth.getMonth() + dir, 1);
      setAnchor(next);
      setMiniCalMonth(next);
    }
  }
  function jumpToToday() {
    setAnchor(today);
    setMiniCalMonth(today);
  }
  // Direct month/year jump — keeps the anchor's day-of-month where possible
  // (clamped to the target month's last day) so switching years in Day/Week
  // view doesn't silently reset which day is selected.
  function jumpToMonthYear(year: number, month: number) {
    const lastDay = new Date(year, month + 1, 0).getDate();
    const next = new Date(year, month, Math.min(anchor.getDate(), lastDay));
    setAnchor(next);
    setMiniCalMonth(next);
  }
  const yearOptions = useMemo(() => {
    const current = today.getFullYear();
    const options = new Set<number>();
    for (let y = current - 5; y <= current + 5; y++) options.add(y);
    options.add(anchor.getFullYear());
    options.add(miniCalMonth.getFullYear());
    return Array.from(options).sort((a, b) => a - b);
  }, [today, anchor, miniCalMonth]);

  // Events in the visible range, for the sidebar donut + bottom stat row —
  // recomputed whenever the date range or filters change.
  const visibleEvents = useMemo(
    () => filteredEvents.filter((ev) => ev.event_date >= rangeStartIso && ev.event_date <= rangeEndIso),
    [filteredEvents, rangeStartIso, rangeEndIso]
  );

  const typeCounts = useMemo(() => {
    const counts = new Map<EventType, number>();
    for (const ev of visibleEvents) counts.set(ev.event_type, (counts.get(ev.event_type) ?? 0) + 1);
    return counts;
  }, [visibleEvents]);

  const avgOccupancy =
    totalCapacity > 0 && visibleEvents.length > 0
      ? Math.round(
          (visibleEvents.reduce((s, ev) => s + (ev.guest_count_estimate ?? 0), 0) /
            (visibleEvents.length * totalCapacity)) *
            100
        )
      : null;
  const cancelledCount = visibleEvents.filter((ev) => ev.status === "cancelled").length;

  const upcomingEvents = useMemo(() => {
    const todayIso = localIsoDate(today);
    const source = upcoming
      ? upcoming.filter(
          (ev) =>
            (roomFilter === "all" || ev.room_ids.includes(roomFilter)) &&
            (typeFilter === "all" || ev.event_type === typeFilter) &&
            (statusFilter === "all" || ev.status === statusFilter)
        )
      : filteredEvents;
    return source.filter((ev) => ev.event_date >= todayIso && ev.status !== "cancelled").slice(0, 5);
  }, [upcoming, filteredEvents, today, roomFilter, typeFilter, statusFilter]);

  const monthCells = buildMonthCells(miniCalMonth.getFullYear(), miniCalMonth.getMonth());
  const roomIds = rooms.map((r) => r.id);
  // Legend: every room, plus "Без сала" when a shown event has no room.
  const hasRoomless = filteredEvents.some((ev) => !ev.room_ids.some((id) => roomIds.includes(id)));
  const todayIso = localIsoDate(today);
  const activeFilters = [roomFilter, typeFilter, statusFilter].filter((f) => f !== "all").length;

  return (
    <div className="wrap cal-page">
      <section className="panel">
        <div className="panel-h cal-toolbar">
          <div className="seg">
            {(["day", "week", "month"] as ViewMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={viewMode === mode}
                onClick={() => {
                  // Open the month view on the month being looked at.
                  if (mode === "month") setMiniCalMonth(anchor);
                  setViewMode(mode);
                }}
              >
                {mode === "day" ? "Ден" : mode === "week" ? "Недела" : "Месец"}
              </button>
            ))}
          </div>
          <div className="cal-nav">
            <button className="sq" type="button" aria-label="Претходно" onClick={() => step(-1)}>
              <Icon name="left" size="sm" />
            </button>
            <span className="cal-range">{rangeLabel}</span>
            <button className="sq" type="button" aria-label="Следно" onClick={() => step(1)}>
              <Icon name="right" size="sm" />
            </button>
            <button className="btn btn-ghost cal-today-wide" type="button" onClick={jumpToToday}>
              Денес
            </button>
            <select
              className="fld cal-jump"
              aria-label="Оди на месец"
              value={anchor.getMonth()}
              onChange={(e) => jumpToMonthYear(anchor.getFullYear(), Number(e.target.value))}
            >
              {MK_MONTHS.map((name, i) => (
                <option key={name} value={i}>{name}</option>
              ))}
            </select>
            <select
              className="fld cal-jump"
              aria-label="Оди на година"
              value={anchor.getFullYear()}
              onChange={(e) => jumpToMonthYear(Number(e.target.value), anchor.getMonth())}
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          {isPhone ? (
            <div className="cal-phone-bar">
              <button type="button" className="btn btn-ghost" onClick={jumpToToday}>
                Денес
              </button>
              <button
                type="button"
                className={`btn btn-ghost cal-filter-toggle${activeFilters ? " is-active" : ""}`}
                aria-expanded={filtersOpen}
                aria-controls="cal-filters"
                onClick={() => setFiltersOpen((v) => !v)}
              >
                <Icon name="filter" size="sm" /> Филтри{activeFilters ? ` (${activeFilters})` : ""}
              </button>
            </div>
          ) : null}
          {isPhone && !venueReadOnly ? (
            <Link className="btn btn-gold cal-new-phone" href="/venue/events/new">
              <Icon name="plus" size="sm" /> Нов настан
            </Link>
          ) : null}
          <div id="cal-filters" className={`cal-filters${filtersOpen ? " is-open" : ""}`}>
            <select className="fld" value={roomFilter} onChange={(e) => setRoomFilter(e.target.value)}>
              <option value="all">Сите сали</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>{r.archived_at ? `${r.name} (архивирана)` : r.name}</option>
              ))}
            </select>
            <select
              className="fld"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as "all" | EventType)}
            >
              <option value="all">Сите типови</option>
              {(Object.keys(TYPE_META) as EventType[]).map((t) => (
                <option key={t} value={t}>{TYPE_META[t].label}</option>
              ))}
            </select>
            <select
              className="fld"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | EventStatus)}
            >
              <option value="all">Сите статуси</option>
              {(Object.keys(STATUS_META) as EventStatus[]).map((s) => (
                <option key={s} value={s}>{STATUS_META[s].label}</option>
              ))}
            </select>
            {isPhone || venueReadOnly ? null : (
              <Link className="btn btn-gold" href="/venue/events/new">
                <Icon name="plus" size="sm" /> Нов настан
              </Link>
            )}
          </div>
        </div>

        <div className="cal-body">
          <div className="cal-main">
            {rooms.length > 0 ? (
              <div className="cal-legend" aria-label="Боја по сала">
                <span className="cal-legend-t">Сали</span>
                {/* An archived hall (0190) only while a shown event is in it. */}
                {rooms.filter((r) => !r.archived_at || filteredEvents.some((ev) => ev.room_ids.includes(r.id))).map((r) => (
                  <span key={r.id} className="cal-legend-item">
                    <i style={{ background: roomColor(r.id, roomIds) }} aria-hidden="true" />
                    {r.name}
                  </span>
                ))}
                {hasRoomless ? (
                  <span className="cal-legend-item">
                    <i style={{ background: NO_ROOM_COLOR }} aria-hidden="true" />
                    Без сала
                  </span>
                ) : null}
              </div>
            ) : null}
            {viewMode === "month" ? (
              <MonthGrid
                cells={monthCells}
                monthDate={miniCalMonth}
                todayIso={todayIso}
                eventsByDate={eventsByDate}
                continuedByDate={continuedByDate}
                roomIds={roomIds}
                onSelectDay={(iso) => {
                  setAnchor(new Date(`${iso}T00:00:00`));
                  setViewMode("day");
                }}
              />
            ) : isPhone ? (
              <DayList days={daysInView} todayIso={todayIso} eventsByDate={eventsByDate} continuedByDate={continuedByDate} rooms={rooms} grouped={viewMode === "week"} />
            ) : (
              <TimeGrid days={daysInView} todayIso={todayIso} eventsByDate={eventsByDate} continuedByDate={continuedByDate} rooms={rooms} />
            )}
          </div>

          <div className="cal-side">
            <div className="cal-side-block cal-side-mini">
              <div className="mini-cal-nav">
                <button
                  className="sq"
                  type="button"
                  aria-label="Претходен месец"
                  onClick={() => setMiniCalMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))}
                >
                  <Icon name="left" size="sm" />
                </button>
                <div className="mini-cal-jump">
                  <select
                    className="fld cal-jump"
                    aria-label="Оди на месец"
                    value={miniCalMonth.getMonth()}
                    onChange={(e) => setMiniCalMonth(new Date(miniCalMonth.getFullYear(), Number(e.target.value), 1))}
                  >
                    {MK_MONTHS.map((name, i) => (
                      <option key={name} value={i}>{name}</option>
                    ))}
                  </select>
                  <select
                    className="fld cal-jump"
                    aria-label="Оди на година"
                    value={miniCalMonth.getFullYear()}
                    onChange={(e) => setMiniCalMonth(new Date(Number(e.target.value), miniCalMonth.getMonth(), 1))}
                  >
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
                <button
                  className="sq"
                  type="button"
                  aria-label="Следен месец"
                  onClick={() => setMiniCalMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))}
                >
                  <Icon name="right" size="sm" />
                </button>
              </div>
              <div className="mini-cal">
                {MK_DAYS_SHORT.map((d) => (
                  <span className="mc-h" key={d}>{d.slice(0, 1)}</span>
                ))}
                {monthCells.map((day, i) => {
                  const iso = day != null
                    ? `${miniCalMonth.getFullYear()}-${String(miniCalMonth.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
                    : null;
                  return (
                    <span
                      key={i}
                      className={`mc-d${iso === todayIso ? " is-today" : ""}${day == null ? " is-blank" : ""}`}
                      style={day != null ? { cursor: "pointer" } : undefined}
                      onClick={
                        iso
                          ? () => {
                              setAnchor(new Date(`${iso}T00:00:00`));
                            }
                          : undefined
                      }
                    >
                      {day ?? ""}
                      {iso ? <DayDots colors={(eventsByDate.get(iso) ?? []).map((ev) => eventRoomColor(ev.room_ids, roomIds))} /> : null}
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="cal-side-block">
              <p className="card-t">Претстојни настани</p>
              {upcomingEvents.length === 0 ? (
                <div className="empty" style={{ padding: "14px 0" }}>Нема претстојни настани.</div>
              ) : (
                upcomingEvents.map((ev) => {
                  const type = { ...TYPE_META[ev.event_type], label: eventTypeLabel(ev) };
                  const d = new Date(`${ev.event_date}T00:00:00`);
                  const range = formatTimeRange(ev.start_time, ev.end_time);
                  return (
                    <div className="up-row" key={ev.id}>
                      <span className="up-dot" style={{ background: eventRoomColor(ev.room_ids, roomIds) }} />
                      <span>
                        {range ? <b>{range}</b> : null}
                        <span>
                          {type.label} — {ev.couple_names} <ChangeMark sections={ev.unseenSections} />
                          <br />
                          {d.getDate()} {MK_MONTHS[d.getMonth()]}
                        </span>
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="cal-side-block cal-side-types">
              <p className="card-t">Типови на настани {viewMode === "week" ? "(неделно)" : viewMode === "day" ? "(денес)" : "(месечно)"}</p>
              <TypeDonut counts={typeCounts} total={visibleEvents.length} />
            </div>
          </div>
        </div>
      </section>

      <section className="cal-stats">
        <StatCard icon="cal-dot" label="Настани" sub={viewMode === "week" ? "во неделава" : viewMode === "day" ? "денес" : "во месецов"} value={visibleEvents.length} />
        {Array.from(typeCounts.entries()).map(([type, count]) => (
          <StatCard key={type} icon={TYPE_META[type].icon} label={TYPE_META[type].label} sub="настани" value={count} color={TYPE_META[type].color} />
        ))}
        <StatCard icon="occ" label="Просечна пополнетост" sub="по настан" value={avgOccupancy != null ? `${avgOccupancy}%` : "—"} />
        <StatCard icon="ban" label="Откажани" sub={viewMode === "week" ? "во неделава" : viewMode === "day" ? "денес" : "во месецов"} value={cancelledCount} />
      </section>
    </div>
  );
}

function StatCard({
  icon,
  label,
  sub,
  value,
  color,
}: {
  icon: string;
  label: string;
  sub: string;
  value: string | number;
  color?: string;
}) {
  return (
    <div className="tile">
      <span className="badge" style={color ? { color, background: `${color}1a` } : undefined}>
        <Icon name={icon} size="lg" />
      </span>
      <div>
        <div className="num">{value}</div>
        <div className="lab">{label}<span>{sub}</span></div>
      </div>
    </div>
  );
}

function MonthGrid({
  cells,
  monthDate,
  todayIso,
  eventsByDate,
  continuedByDate,
  roomIds,
  onSelectDay,
}: {
  cells: (number | null)[];
  monthDate: Date;
  todayIso: string;
  eventsByDate: Map<string, EventDetail[]>;
  continuedByDate: Map<string, EventDetail[]>;
  roomIds: string[];
  onSelectDay: (iso: string) => void;
}) {
  return (
    <div className="cal-month-grid">
      {MK_DAYS_SHORT.map((d) => (
        <div className="cal-month-h" key={d}>{d}</div>
      ))}
      {cells.map((day, i) => {
        if (day == null) return <div className="cal-month-cell is-blank" key={i} />;
        const iso = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const dayEvents = eventsByDate.get(iso) ?? [];
        const shown = dayEvents.slice(0, 3);
        const overflow = dayEvents.length - shown.length;
        return (
          <div
            key={i}
            className={`cal-month-cell${iso === todayIso ? " is-today" : ""}`}
            onClick={() => onSelectDay(iso)}
          >
            <span className="cal-month-top">
              <span className="cal-month-daynum">{day}</span>
              {dayEvents.length > 1 ? <span className="cal-multi">{countOf(dayEvents.length, "настан", "настани")}</span> : null}
            </span>
            <div className="cal-month-chips">
              {(continuedByDate.get(iso) ?? []).map((ev) => {
                const color = eventRoomColor(ev.room_ids, roomIds);
                return (
                  <span key={`c${ev.id}`} className="cal-month-chip is-cont" title={`${eventTypeLabel(ev)} · продолжува до ${formatTime(ev.end_time)}`} style={{ color, borderLeft: `3px dashed ${color}` }}>
                    ↳ {ev.couple_names}
                  </span>
                );
              })}
              {shown.map((ev) => {
                const color = eventRoomColor(ev.room_ids, roomIds);
                return (
                <span key={ev.id} className="cal-month-chip" title={eventTypeLabel(ev)} style={{ background: `${color}1f`, color, borderLeft: `3px solid ${color}` }}>
                  <Icon name={TYPE_META[ev.event_type].icon} size="sm" />
                  {ev.couple_names}
                  <ChangeMark sections={ev.unseenSections} />
                </span>
                );
              })}
              {overflow > 0 ? <span className="cal-month-more">+{overflow}</span> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Phones: the day (or each day of the week) as a list of its events. */
function DayList({
  days,
  todayIso,
  eventsByDate,
  continuedByDate,
  rooms,
  grouped,
}: {
  days: Date[];
  todayIso: string;
  eventsByDate: Map<string, EventDetail[]>;
  continuedByDate: Map<string, EventDetail[]>;
  rooms: RoomWithSeatTotal[];
  grouped: boolean;
}) {
  const roomIds = rooms.map((r) => r.id);
  const byStart = (a: EventDetail, b: EventDetail) => (a.start_time ?? "").localeCompare(b.start_time ?? "");
  const weekTotal = days.reduce((n, d) => n + (eventsByDate.get(localIsoDate(d))?.length ?? 0) + (continuedByDate.get(localIsoDate(d))?.length ?? 0), 0);
  if (grouped && weekTotal === 0) return <p className="cal-list-empty">Нема настани оваа недела.</p>;
  return (
    <div className="cal-list">
      {days.map((d) => {
        const iso = localIsoDate(d);
        const dayEvents = [...(eventsByDate.get(iso) ?? [])].sort(byStart);
        const continued = continuedByDate.get(iso) ?? [];
        if (grouped && dayEvents.length === 0 && continued.length === 0) return null;
        return (
          <section key={iso} className="cal-list-day" aria-label={`${MK_DAYS_LONG[(d.getDay() + 6) % 7]} ${d.getDate()} ${MK_MONTHS[d.getMonth()]}`}>
            {grouped ? (
              <h3 className={`cal-list-h${iso === todayIso ? " is-today" : ""}`}>
                {MK_DAYS_LONG[(d.getDay() + 6) % 7]}, {d.getDate()} {MK_MONTHS[d.getMonth()]}
              </h3>
            ) : null}
            {continued.map((ev) => {
              const color = eventRoomColor(ev.room_ids, roomIds);
              return (
                <Link key={`c${ev.id}`} href={`/venue/events?event=${ev.id}`} className="cal-list-row is-cont" style={{ borderLeftColor: color }}>
                  <span className="cal-list-time">до {formatTime(ev.end_time)}</span>
                  <span className="cal-list-main">
                    <b>{ev.couple_names}</b>
                    <span>{eventTypeLabel(ev)} · продолжува од претходниот ден</span>
                  </span>
                </Link>
              );
            })}
            {dayEvents.length === 0 && continued.length > 0 ? null : dayEvents.length === 0 ? (
              <p className="cal-list-empty">Нема настани овој ден.</p>
            ) : (
              dayEvents.map((ev) => {
                const color = eventRoomColor(ev.room_ids, roomIds);
                const roomNames = ev.room_ids.map((id) => rooms.find((r) => r.id === id)?.name).filter(Boolean).join(", ");
                const status = STATUS_META[ev.status];
                return (
                  <Link key={ev.id} href={`/venue/events?event=${ev.id}`} className="cal-list-row" style={{ borderLeftColor: color }}>
                    <span className="cal-list-time">{formatTime(ev.start_time) ?? "—"}</span>
                    <span className="cal-list-main">
                      <b>
                        {ev.couple_names} <ChangeMark sections={ev.unseenSections} />
                      </b>
                      <span>
                        {[eventTypeLabel(ev), roomNames || "Без сала", ev.guest_count_estimate != null ? `${countOf(ev.guest_count_estimate, "гостин", "гости")}` : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    {status ? <span className={`pill ${status.pill}`}>{status.label}</span> : null}
                  </Link>
                );
              })
            )}
          </section>
        );
      })}
    </div>
  );
}

function TimeGrid({
  days,
  todayIso,
  eventsByDate,
  continuedByDate,
  rooms,
}: {
  days: Date[];
  todayIso: string;
  eventsByDate: Map<string, EventDetail[]>;
  continuedByDate: Map<string, EventDetail[]>;
  rooms: RoomWithSeatTotal[];
}) {
  // Read the clock only in the browser: rendered on the server it is the
  // server's time zone (UTC), which drew the line two hours early.
  const [nowMinutes, setNowMinutes] = useState<number | null>(null);
  useEffect(() => {
    // Skopje's wall clock (decision 8), not the device's.
    const tick = () => setNowMinutes(timeToMinutes(nowLocalIn().slice(11)));
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);
  const { from: hourFrom, to: hourTo } = gridHours(days.flatMap((d) => eventsByDate.get(localIsoDate(d)) ?? []));
  const gridHeight = (hourTo - hourFrom) * ROW_HEIGHT;
  const hours = Array.from({ length: hourTo - hourFrom }, (_, i) => i);
  // Before the first hour shown (e.g. 01:00), "now" is the small-hours tail
  // of *yesterday's* column, where last night's events are drawn.
  const nowIsTail = nowMinutes !== null && nowMinutes < hourFrom * 60;
  const nowGridMinutes = nowMinutes === null ? null : nowIsTail ? nowMinutes + 24 * 60 : nowMinutes;
  const nowLineIso = nowIsTail ? addDaysToIso(todayIso, -1) : todayIso;
  const showNowLine = nowGridMinutes !== null && nowGridMinutes <= hourTo * 60;

  return (
    <div className={`cal-grid${days.length === 1 ? " is-day" : ""}`} style={{ gridTemplateColumns: `56px repeat(${days.length}, 1fr)` }}>
      <div className="cal-grid-corner" />
      {days.map((d) => {
        const iso = localIsoDate(d);
        return (
          <div className={`cal-day-head${iso === todayIso ? " is-today" : ""}`} key={iso}>
            <span className="cal-day-name">{MK_DAYS_LONG[(d.getDay() + 6) % 7].slice(0, 3)}</span>
            <span className="cal-day-num">{d.getDate()} {MK_MONTHS[d.getMonth()].slice(0, 3)}</span>
            {(eventsByDate.get(iso)?.length ?? 0) > 1 ? (
              <span className="cal-multi">{countOf(eventsByDate.get(iso)!.length, "настан", "настани")}</span>
            ) : null}
            {/* The grid draws a night's tail in the column it started in; the next day only notes it. */}
            {(continuedByDate.get(iso) ?? []).map((ev) => (
              <Link key={`c${ev.id}`} href={`/venue/events?event=${ev.id}`} className="cal-cont" title={eventTypeLabel(ev)}>
                ↳ {ev.couple_names} · продолжува до {formatTime(ev.end_time)}
              </Link>
            ))}
          </div>
        );
      })}

      <div className="cal-gutter" style={{ height: gridHeight }}>
        {hours.map((i) => (
          <div className="cal-hour-label" key={i} style={{ top: i * ROW_HEIGHT }}>
            {String((hourFrom + i) % 24).padStart(2, "0")}:00
          </div>
        ))}
      </div>

      {days.map((d) => {
        const iso = localIsoDate(d);
        const dayEvents = eventsByDate.get(iso) ?? [];
        // Events that overlap in time share the column as thinner side-by-side lanes.
        const lanes = assignLanes(dayEvents, eventMinutes);
        return (
          <div className="cal-day-col" key={iso} style={{ height: gridHeight }}>
            {hours.map((i) => (
              <div className="cal-hour-line" key={i} style={{ top: i * ROW_HEIGHT }} />
            ))}
            {iso === nowLineIso && showNowLine ? (
              <div
                className="cal-now-line"
                style={{ top: (((nowGridMinutes ?? 0) - hourFrom * 60) / 60) * ROW_HEIGHT }}
              />
            ) : null}
            {dayEvents.map((ev) => {
              const type = { ...TYPE_META[ev.event_type], label: eventTypeLabel(ev) };
              const color = eventRoomColor(ev.room_ids, rooms.map((r) => r.id));
              const { start: startMin, end: endMin } = eventMinutes(ev);
              const top = Math.max(0, ((startMin - hourFrom * 60) / 60) * ROW_HEIGHT);
              const height = Math.max(24, ((endMin - startMin) / 60) * ROW_HEIGHT);
              const { lane, lanes: laneCount } = lanes.get(ev) ?? { lane: 0, lanes: 1 };
              const roomNames = ev.room_ids.map((id) => rooms.find((r) => r.id === id)?.name).filter(Boolean).join(", ");
              return (
                <Link
                  href={`/venue/events?event=${ev.id}`}
                  key={ev.id}
                  className={`cal-event${laneCount > 1 ? " is-lane" : ""}`}
                  title={[formatTimeRange(ev.start_time, ev.end_time) ?? "Без време", ev.couple_names, type.label, roomNames || "Без сала"].join(" · ")}
                  style={{
                    top,
                    height,
                    left: `calc(${(lane / laneCount) * 100}% + 3px)`,
                    width: `calc(${100 / laneCount}% - 6px)`,
                    background: `${color}22`,
                    borderLeftColor: color,
                    color,
                  }}
                >
                  {/* A thin lane only fits the start time; the full range is in the title. */}
                  <b><Icon name={type.icon} size="sm" />{(laneCount > 1 ? formatTime(ev.start_time) : formatTimeRange(ev.start_time, ev.end_time)) ?? "Без време"}</b>
                  <span>{ev.couple_names} <ChangeMark sections={ev.unseenSections} /></span>
                  {height > 46 ? <span className="cal-event-sub">{[roomNames, ev.guest_count_estimate != null ? `${countOf(ev.guest_count_estimate, "гостин", "гости")}` : null].filter(Boolean).join(" · ")}</span> : null}
                </Link>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function TypeDonut({ counts, total }: { counts: Map<EventType, number>; total: number }) {
  const types = (Object.keys(TYPE_META) as EventType[]).filter((t) => (counts.get(t) ?? 0) > 0);
  const R = 15.9155;
  let offset = 0;

  return (
    <div className="cal-donut-wrap">
      <svg viewBox="0 0 36 36" className="cal-donut">
        <circle cx="18" cy="18" r={R} fill="none" stroke="var(--line)" strokeWidth="4" />
        {total > 0
          ? types.map((t) => {
              const count = counts.get(t) ?? 0;
              const pct = (count / total) * 100;
              const circle = (
                <circle
                  key={t}
                  cx="18"
                  cy="18"
                  r={R}
                  fill="none"
                  stroke={TYPE_META[t].color}
                  strokeWidth="4"
                  strokeDasharray={`${pct} ${100 - pct}`}
                  strokeDashoffset={25 - offset}
                  strokeLinecap="butt"
                />
              );
              offset += pct;
              return circle;
            })
          : null}
        <text x="18" y="16.5" textAnchor="middle" className="cal-donut-total">{total}</text>
        <text x="18" y="22.5" textAnchor="middle" className="cal-donut-label">настани</text>
      </svg>
      <div className="cal-donut-legend">
        {types.length === 0 ? (
          <span className="muted">Нема настани во периодов.</span>
        ) : (
          types.map((t) => (
            <span key={t} className="cal-donut-legend-row">
              <i style={{ background: TYPE_META[t].color }} />
              {TYPE_META[t].label}
              <b>{Math.round(((counts.get(t) ?? 0) / total) * 100)}%</b>
            </span>
          ))
        )}
      </div>
    </div>
  );
}
