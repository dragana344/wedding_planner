"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";
import { STATUS_META, TYPE_META, eventTypeLabel, formatTimeRange } from "@/lib/venue/event-display";
import { countOf } from "@/lib/plural";
import type { RoomWithSeatTotal, TableType } from "@/lib/venue/rooms";
import type { MenuTemplateWithItemCount } from "@/lib/venue/menus";
import { ChangeMark } from "./ChangeMark";
import { DayDots } from "./DayDots";
import { eventRoomColor } from "@/lib/venue/calendar-colors";
import type { EventDetail } from "@/lib/venue/events";
import { RESERVATION_STATUS_META, type Reservation } from "@/lib/venue/reservations";
import { TABLE_RESERVATIONS_ENABLED } from "@/lib/venue/demo-scope";
import { FloorPlanCanvas, PX_PER_CM, type CanvasElement } from "./FloorPlanCanvas";
import { FIXED_LABELS, FIXED_TYPE_COLORS, MOVABLE_LABELS, numberTables, type FixedElement, type RoomLayoutElement } from "@/lib/venue/floorplan";

/** Max height (px) the scaled-down mini floor-plan is allowed to take up. */
const MINI_FLOORPLAN_MAX_HEIGHT = 550;

export interface RoomLayout {
  fixedElements: FixedElement[];
  layoutElements: RoomLayoutElement[];
  tableTypes: TableType[];
}

const MK_MONTHS = [
  "Јануари", "Февруари", "Март", "Април", "Мај", "Јуни",
  "Јули", "Август", "Септември", "Октомври", "Ноември", "Декември",
];
const MK_DAYS_SHORT = ["Пон", "Вто", "Сре", "Чет", "Пет", "Саб", "Нед"];
const MK_DAYS_LONG = ["Недела", "Понеделник", "Вторник", "Среда", "Четврток", "Петок", "Сабота"];

function formatDateLong(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  return `${MK_DAYS_LONG[d.getDay()]}, ${d.getDate()} ${MK_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

// Intl's mk-MK thousands-separator formatting differs between Node (SSR) and
// the browser (client render), which trips a hydration mismatch — so this
// formats manually instead of via toLocaleString.
function formatCount(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
const QUICK_ACTIONS = [
  { href: "/venue/events/new", icon: "plus", title: "КРЕИРАЈ НАСТАН", sub: "Нов настан за секунди", primary: true },
  { href: "/venue/reservations", icon: "book", title: "РЕЗЕРВАЦИИ", sub: "Резервирај маса / термин", primary: true },
  { href: "/venue/events", icon: "cal-dot", title: "НАСТАНИ", sub: "Сите настани и прослави", primary: false },
  { href: "/venue/calendar", icon: "cal", title: "КАЛЕНДАР", sub: "Преглед по денови", primary: false },
  { href: "/venue/notifications", icon: "mega", title: "ИЗВЕСТУВАЊА", sub: "Известувања и потсетници", primary: false },
];

/** A panel with nothing to show yet, distinguishing "no data" from "not built". */
function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty" style={{ padding: "34px 20px" }}>
      {children}
    </div>
  );
}

export function DashboardClient({
  today,
  rooms,
  roomLayouts,
  menuTemplates,
  todayEvents,
  continuedEvents = [],
  todayReservations,
  upcomingEvents,
  weekCounts,
  monthEventDays,
  monthLabel,
  nextMonthEventDays,
  nextMonthLabel,
  stats,
}: {
  today: string;
  rooms: RoomWithSeatTotal[];
  roomLayouts: Record<string, RoomLayout>;
  menuTemplates: MenuTemplateWithItemCount[];
  todayEvents: EventDetail[];
  /** Yesterday's events that run past midnight into today ("продолжува од вчера"). */
  continuedEvents?: EventDetail[];
  todayReservations: Reservation[];
  upcomingEvents: EventDetail[];
  weekCounts: { iso: string; count: number }[];
  /** Day-of-month -> that day's events, as each event's room ids. */
  monthEventDays: Record<number, string[][]>;
  monthLabel: string;
  nextMonthEventDays: Record<number, string[][]>;
  nextMonthLabel: string;
  stats: {
    todayCount: number;
    todayGuests: number;
    peakGuests: number;
    inPreparation: number;
    completedToday: number;
    upcomingCount: number;
    totalCapacity: number;
  };
}) {
  const venueReadOnly = useReadOnly();
  const [selectedRoomId, setSelectedRoomId] = useState(rooms[0]?.id ?? "");
  // B6: "" = every hall. Picking a hall filters the lists and shows its plan.
  const [roomFilter, setRoomFilter] = useState("");
  const inRoom = <T extends { room_ids?: string[]; room_id?: string | null }>(item: T) =>
    !roomFilter || (item.room_ids ? item.room_ids.includes(roomFilter) : item.room_id === roomFilter);
  const shownTodayEvents = todayEvents.filter(inRoom);
  const shownContinued = continuedEvents.filter(inRoom);
  const shownUpcomingEvents = upcomingEvents.filter(inRoom);
  // Cancelled bookings are kept as history (0174) but aren't part of today;
  // completed ones did happen, so they stay listed and counted.
  const shownReservations = todayReservations.filter((r) => r.status !== "cancelled").filter(inRoom);
  const selectedRoom = rooms.find((r) => r.id === selectedRoomId);
  const selectedLayout = roomLayouts[selectedRoomId];

  // Any reservation today that hasn't been cancelled or already completed
  // marks its table(s) as taken — status doesn't matter beyond that for this
  // at-a-glance view (unlike the booking flow on /venue/reservations, this
  // panel has no time-slot picker, so it answers "is this table used at all
  // today", not "is it free right now"). A completed reservation means the
  // table already freed up.
  const reservedTableIds = new Set(
    todayReservations.filter((r) => r.status !== "cancelled" && r.status !== "completed").flatMap((r) => r.table_ids)
  );
  // A full event (a wedding) holds its whole hall, so every table in it is taken.
  const hallTaken = [...todayEvents, ...continuedEvents].some(
    (ev) => ev.seating_mode !== "mini" && ev.status !== "cancelled" && ev.status !== "completed" && ev.room_ids.includes(selectedRoomId),
  );

  const tableNumbers = useMemo(
    () => (selectedLayout ? numberTables(selectedLayout.layoutElements) : new Map<string, number>()),
    [selectedLayout]
  );

  const roomCanvasElements: CanvasElement[] = selectedLayout
    ? [
        ...selectedLayout.fixedElements.map((el) => ({
          id: el.id,
          x_cm: el.x_cm,
          y_cm: el.y_cm,
          width_cm: el.width_cm,
          height_cm: el.height_cm,
          color: FIXED_TYPE_COLORS[el.element_type],
          label: el.label ?? FIXED_LABELS[el.element_type],
          shape: "rect" as const,
          locked: true,
        })),
        ...selectedLayout.layoutElements.map((el) => {
          const isTable = el.element_type === "table";
          const tableType = el.table_type_id ? selectedLayout.tableTypes.find((tt) => tt.id === el.table_type_id) : null;
          const shape: "rect" | "circle" = isTable && tableType?.shape === "round" ? "circle" : "rect";
          const color = !isTable ? "#737373" : hallTaken || reservedTableIds.has(el.id) ? "#DC2626" : "#16A34A";
          return {
            id: el.id,
            x_cm: el.x_cm,
            y_cm: el.y_cm,
            width_cm: el.width_cm,
            height_cm: el.length_cm,
            color,
            label:
              isTable && tableNumbers.get(el.id) != null
                ? tableType
                  ? `${tableNumbers.get(el.id)} (${tableType.seats})`
                  : String(tableNumbers.get(el.id))
                : (el.label ?? tableType?.name ?? MOVABLE_LABELS[el.element_type]),
            shape,
            locked: true,
          };
        }),
      ]
    : [];

  // Scale the mini floor-plan down to fit the panel entirely, instead of
  // clipping a real-scale render behind a scrollbar — this is an at-a-glance
  // overview, not the editable floor-plan page, so the whole room should
  // always be visible at once regardless of its real-world size.
  const floorplanWrapperRef = useRef<HTMLDivElement>(null);
  const [floorplanContainerWidth, setFloorplanContainerWidth] = useState(0);
  useEffect(() => {
    const el = floorplanWrapperRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      setFloorplanContainerWidth(entries[0].contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const roomCanvasWidthPx = (selectedRoom?.width_cm ?? 0) * PX_PER_CM;
  const roomCanvasHeightPx = (selectedRoom?.height_cm ?? 0) * PX_PER_CM;
  const floorplanScale =
    roomCanvasWidthPx > 0 && roomCanvasHeightPx > 0 && floorplanContainerWidth > 0
      ? Math.min(floorplanContainerWidth / roomCanvasWidthPx, MINI_FLOORPLAN_MAX_HEIGHT / roomCanvasHeightPx, 1)
      : 1;

  const maxWeek = Math.max(1, ...weekCounts.map((w) => w.count));
  const occupancy =
    stats.totalCapacity > 0
      ? Math.round((stats.peakGuests / stats.totalCapacity) * 100)
      : null;
  const overCapacity = occupancy != null && occupancy > 100;

  // Month grid, Monday-first, for the mini calendar — shared by both the
  // current and next month's blocks.
  function buildMonthCells(year: number, month: number): (number | null)[] {
    const first = new Date(year, month, 1);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    return [
      ...Array.from({ length: lead }, () => null),
      ...Array.from({ length: days }, (_, i) => i + 1),
    ];
  }
  const roomIds = rooms.map((r) => r.id);
  const dotColor = (eventRoomIds: string[]) => eventRoomColor(eventRoomIds, roomIds);
  const todayDate = new Date(`${today}T00:00:00`);
  const monthCells = buildMonthCells(todayDate.getFullYear(), todayDate.getMonth());
  const todayDay = Number(today.slice(8, 10));

  const nextMonthDate = new Date(todayDate.getFullYear(), todayDate.getMonth() + 1, 1);
  const nextMonthCells = buildMonthCells(nextMonthDate.getFullYear(), nextMonthDate.getMonth());

  // Phone summary (dm-sum): today's counts in one card, shown under 900px only.
  const reservationGuests = shownReservations.reduce((n, r) => n + r.party_size, 0);
  const eventGuests = shownTodayEvents.reduce((n, e) => n + (e.guest_count_estimate ?? 0), 0);
  const nothingToday = shownTodayEvents.length === 0 && (!TABLE_RESERVATIONS_ENABLED || shownReservations.length === 0);
  const wrapClass = [
    "wrap dm",
    shownTodayEvents.length === 0 ? "dm-no-events" : "",
    TABLE_RESERVATIONS_ENABLED && shownReservations.length === 0 ? "dm-no-res" : "",
    TABLE_RESERVATIONS_ENABLED ? "" : "dm-res-off",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapClass}>
      <section className="dm-sum" aria-label="Денес накратко">
        <p className="dm-sum-eyebrow">Денес · {formatDateLong(today).replace(/ \d{4}$/, "")}</p>
        <div className="dm-sum-nums">
          <div>
            <b>{shownTodayEvents.length}</b>
            <span>{shownTodayEvents.length === 1 ? "настан" : "настани"}</span>
          </div>
          {TABLE_RESERVATIONS_ENABLED ? (
            <div>
              <b>{shownReservations.length}</b>
              <span>{shownReservations.length === 1 ? "резервација" : "резервации"}</span>
            </div>
          ) : null}
          <div>
            <b>{formatCount(eventGuests + reservationGuests)}</b>
            <span>гости</span>
          </div>
        </div>
        {occupancy != null && shownTodayEvents.length > 0 ? (
          <div className="dm-sum-occ">
            <span className="dm-sum-bar">
              <span style={{ width: `${Math.min(occupancy, 100)}%` }} className={overCapacity ? "is-over" : undefined} />
            </span>
            <span className="dm-sum-occ-lab">
              Пополнетост <b>{occupancy}%</b> · {stats.peakGuests} од {countOf(stats.totalCapacity, "место", "места")}
            </span>
          </div>
        ) : null}
        {nothingToday ? <p className="dm-sum-empty">Нема ништо закажано денес.</p> : null}
      </section>

      <section className="quick-row">
        {QUICK_ACTIONS.filter((a) => !venueReadOnly || a.href !== "/venue/events/new").map((a) => (
          <Link
            key={a.href}
            href={a.href}
            className={`qa${a.primary ? " qa-primary" : ""}`}
          >
            <span className="qa-ic"><Icon name={a.icon} size="lg" /></span>
            <span className="qa-tx">
              <b>{a.title}</b>
              <span>{a.sub}</span>
            </span>
          </Link>
        ))}
      </section>

      {rooms.length > 1 ? (
        <section className="s3-room-bar">
          <div className="seg s3-room-filter" role="group" aria-label="Сала">
            <button type="button" aria-pressed={roomFilter === ""} onClick={() => setRoomFilter("")}>
              Сите сали
            </button>
            {rooms.map((room) => (
              <button
                key={room.id}
                type="button"
                aria-pressed={roomFilter === room.id}
                onClick={() => {
                  setRoomFilter(room.id);
                  setSelectedRoomId(room.id);
                }}
              >
                {room.name}
              </button>
            ))}
          </div>
          {roomFilter ? (
            <div className="s3-room-links">
              <Link className="btn btn-ghost" href={`/venue/rooms/${roomFilter}/floor-plan`}>
                Детали за салата
              </Link>
              {venueReadOnly ? null : (
                <Link className="btn btn-gold" href={`/venue/events/new?room=${roomFilter}`}>
                  Нов настан во оваа сала
                </Link>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="day-head">
        <span className="day-dot" />
        Денес, {formatDateLong(today)}
      </div>

      <section className="tiles tiles-compact" aria-label="Преглед за денес">
        <div className="tile">
          <span className="badge"><Icon name="cal-dot" size="lg" /></span>
          <div>
            <div className="num">{stats.todayCount}</div>
            <div className="lab">Настани денес<span>без откажаните</span></div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="users" size="lg" /></span>
          <div>
            <div className="num">{formatCount(stats.todayGuests)}</div>
            <div className="lab">Гости денес<span>по проценка</span></div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="occ" size="lg" /></span>
          <div>
            <div className="num" style={overCapacity ? { color: "var(--bad)" } : undefined}>
              {occupancy != null ? `${occupancy}%` : "—"}
            </div>
            <div className="lab">
              Пополнетост
              <span>
                {occupancy == null
                  ? "нема дефинирани маси"
                  : overCapacity
                    ? `${countOf(stats.peakGuests, "гостин", "гости")} > ${countOf(stats.totalCapacity, "место", "места")}`
                    : `${stats.peakGuests} од ${countOf(stats.totalCapacity, "место", "места")}`}
              </span>
            </div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="clock" size="lg" /></span>
          <div>
            <div className="num">{stats.inPreparation}</div>
            <div className="lab">Во подготовка<span>потребна потврда</span></div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="check" size="lg" /></span>
          <div>
            <div className="num">{stats.completedToday}</div>
            <div className="lab">Завршени<span>денес</span></div>
          </div>
        </div>
      </section>

      <div className="dash-grid">
        {/* ---- today's reservations ---- */}
        <section className="panel dm-p-res">
          <div className="panel-h">
            <h2 className="panel-t">
              <Icon name="book" size="sm" /> Резервации за денес
            </h2>
            {TABLE_RESERVATIONS_ENABLED ? (
              <span className="count">{countOf(shownReservations.length, "резервација", "резервации")}</span>
            ) : (
              <span className="pill p-warn">Наскоро</span>
            )}
          </div>
          {!TABLE_RESERVATIONS_ENABLED ? (
            <EmptyNote>
              <b>Резервации на маси: наскоро</b>
              Секојдневните резервации на маси доаѓаат во следната верзија.
            </EmptyNote>
          ) : shownReservations.length === 0 ? (
            <EmptyNote>
              <b>Нема резервации денес</b>
              Нема закажани резервации за {formatDateLong(today)}.
            </EmptyNote>
          ) : (
            <div style={{ padding: "6px 8px" }}>
              {shownReservations.map((r) => {
                const status = RESERVATION_STATUS_META[r.status];
                const room = rooms.find((room) => room.id === r.room_id);
                return (
                  <div className="plan-row" key={r.id}>
                    <span className="plan-dot" style={{ background: "var(--gold)" }} />
                    <span className="plan-time">{r.start_time.slice(0, 5)}</span>
                    <span className="plan-name">
                      <b>{r.guest_name}</b>
                      <span>
                        {[room?.name, `${countOf(r.party_size, "гостин", "гости")}`, r.phone].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className={`pill ${status.pill}`}>{status.label}</span>
                  </div>
                );
              })}
            </div>
          )}
          {TABLE_RESERVATIONS_ENABLED ? (
            <div className="foot">
              <Link className="btn btn-ghost" href="/venue/reservations">
                Види ги сите резервации <Icon name="right" size="sm" />
              </Link>
            </div>
          ) : null}
        </section>

        {/* ---- floor-plan mini overview ---- */}
        <section className="panel dm-p-plan">
          <div className="panel-h">
            <h2 className="panel-t">
              <Icon name="tables" size="sm" /> Распоред на маси
            </h2>
            {rooms.length > 1 ? (
              <div className="seg">
                {rooms.map((room) => (
                  <button
                    key={room.id}
                    type="button"
                    aria-pressed={selectedRoomId === room.id}
                    onClick={() => setSelectedRoomId(room.id)}
                  >
                    {room.name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {!selectedRoom || !selectedLayout ? (
            <EmptyNote>
              <b>Нема простории</b>
              Додадете просторија и маси за да се прикаже распоредот.
            </EmptyNote>
          ) : (
            <>
              {TABLE_RESERVATIONS_ENABLED ? (
                <div className="mini-floorplan-legend">
                  <span><i style={{ background: "#16A34A" }} /> Слободна</span>
                  <span><i style={{ background: "#DC2626" }} /> Резервирана</span>
                </div>
              ) : null}
              <div
                ref={floorplanWrapperRef}
                className="mini-floorplan"
                style={{ height: roomCanvasHeightPx * floorplanScale }}
              >
                <div
                  style={{
                    width: roomCanvasWidthPx,
                    height: roomCanvasHeightPx,
                    transform: `scale(${floorplanScale})`,
                    transformOrigin: "top left",
                  }}
                >
                  <FloorPlanCanvas
                    widthCm={selectedRoom.width_cm}
                    heightCm={selectedRoom.height_cm}
                    elements={roomCanvasElements}
                    selectedElementId={null}
                    onSelect={() => {}}
                    onMoveEnd={() => {}}
                    onResizeEnd={() => {}}
                    onRotateEnd={() => {}}
                    onDelete={() => {}}
                  />
                </div>
              </div>
            </>
          )}
          <div className="foot">
            <span className="count">
              Вкупен капацитет: <b>{stats.totalCapacity}</b> места
              {" · "}
              {countOf(menuTemplates.length, "мени", "менија")}
            </span>
            <Link className="btn btn-ghost" href="/venue/tables">
              Уреди распоред
            </Link>
          </div>
        </section>

        {/* ---- day plan ---- */}
        <section className="panel dm-p-day">
          <div className="panel-h">
            <h2 className="panel-t">
              <Icon name="note" size="sm" /> Дневен план
            </h2>
            <span className="count">{shownTodayEvents.length + shownContinued.length} закажани</span>
          </div>
          {shownTodayEvents.length + shownContinued.length === 0 ? (
            <EmptyNote>
              <b>Нема настани денес</b>
              Нема закажани настани за {formatDateLong(today)}.
            </EmptyNote>
          ) : (
            <div style={{ padding: "6px 8px" }}>
              {shownContinued.map((ev) => {
                const type = { ...TYPE_META[ev.event_type], label: eventTypeLabel(ev) };
                const status = STATUS_META[ev.status];
                const roomNames = ev.room_ids
                  .map((id) => rooms.find((r) => r.id === id)?.name)
                  .filter(Boolean)
                  .join(", ");
                return (
                  <div className="plan-row is-continued" key={`c-${ev.id}`}>
                    <span className="plan-dot" style={{ background: type.color }} />
                    <span className="plan-time">до {ev.end_time?.slice(0, 5)}</span>
                    <span className="plan-name">
                      <b>{ev.couple_names}</b>
                      <span>{[type.label, roomNames || null, "продолжува од вчера"].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className={`pill ${status.pill}`}>{status.label}</span>
                  </div>
                );
              })}
              {shownTodayEvents.map((ev) => {
                const type = { ...TYPE_META[ev.event_type], label: eventTypeLabel(ev) };
                const status = STATUS_META[ev.status];
                const range = formatTimeRange(ev.start_time, ev.end_time);
                const roomNames = ev.room_ids
                  .map((id) => rooms.find((r) => r.id === id)?.name)
                  .filter(Boolean)
                  .join(", ");
                return (
                  <div className="plan-row" key={ev.id}>
                    <span className="plan-dot" style={{ background: type.color }} />
                    <span className="plan-time">{range ?? "Без време"}</span>
                    <span className="plan-name">
                      <b>{ev.couple_names}</b>
                      <ChangeMark sections={ev.unseenSections} />
                      <span>
                        {[
                          type.label,
                          roomNames || null,
                          ev.guest_count_estimate != null
                            ? `${countOf(ev.guest_count_estimate, "гостин", "гости")}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className={`pill ${status.pill}`}>{status.label}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="foot">
            <Link className="btn btn-ghost" href="/venue/events?filter=today">
              Види ги сите настани за денес <Icon name="right" size="sm" />
            </Link>
          </div>
        </section>

        {/* ---- week overview ---- */}
        <section className="panel dm-p-week">
          <div className="panel-h">
            <h2 className="panel-t">Преглед на неделата</h2>
          </div>
          <div style={{ padding: "12px 16px 16px" }}>
            {weekCounts.map((w, i) => (
              <div className="wk-row" key={w.iso}>
                <span className="wk-day">{MK_DAYS_SHORT[i]}</span>
                <span className="wk-bar">
                  <span style={{ width: `${(w.count / maxWeek) * 100}%` }} />
                </span>
                <span className="wk-n">{w.count} наст.</span>
              </div>
            ))}
          </div>
        </section>

        {/* ---- upcoming events ---- */}
        <section className="panel dm-p-up">
          <div className="panel-h">
            <h2 className="panel-t">Претстојни настани</h2>
          </div>
          {shownUpcomingEvents.length === 0 ? (
            <EmptyNote>Нема претстојни настани.</EmptyNote>
          ) : (
            <div style={{ padding: "8px 14px 14px" }}>
              {shownUpcomingEvents.map((ev) => {
                const type = { ...TYPE_META[ev.event_type], label: eventTypeLabel(ev) };
                return (
                  <div className="up-row" key={ev.id}>
                    <span className="up-dot" style={{ background: type.color }} />
                    <span>
                      <b>{ev.couple_names}</b>
                      <ChangeMark sections={ev.unseenSections} />
                      <span>
                        {new Date(`${ev.event_date}T00:00:00`).getDate()}{" "}
                        {MK_MONTHS[new Date(`${ev.event_date}T00:00:00`).getMonth()]}
                        {formatTimeRange(ev.start_time, ev.end_time)
                          ? ` · ${formatTimeRange(ev.start_time, ev.end_time)}`
                          : ""}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* ---- month overview: this month + next, side by side ---- */}
        <section className="panel dm-p-month">
          <div className="panel-h">
            <h2 className="panel-t">Месечен преглед</h2>
          </div>
          <div className="mini-cal-row">
            <div className="mini-cal-block">
              <p className="mini-cal-label">{monthLabel}</p>
              <div className="mini-cal">
                {MK_DAYS_SHORT.map((d) => (
                  <span className="mc-h" key={d}>{d.slice(0, 1)}</span>
                ))}
                {monthCells.map((day, i) => (
                  <span
                    key={i}
                    className={`mc-d${day === todayDay ? " is-today" : ""}${day == null ? " is-blank" : ""}`}
                  >
                    {day ?? ""}
                    {day != null ? <DayDots colors={(monthEventDays[day] ?? []).map(dotColor)} /> : null}
                  </span>
                ))}
              </div>
            </div>
            <div className="mini-cal-block">
              <p className="mini-cal-label">{nextMonthLabel}</p>
              <div className="mini-cal">
                {MK_DAYS_SHORT.map((d) => (
                  <span className="mc-h" key={d}>{d.slice(0, 1)}</span>
                ))}
                {nextMonthCells.map((day, i) => (
                  <span key={i} className={`mc-d${day == null ? " is-blank" : ""}`}>
                    {day ?? ""}
                    {day != null ? <DayDots colors={(nextMonthEventDays[day] ?? []).map(dotColor)} /> : null}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div className="foot">
            <Link className="btn btn-ghost" href="/venue/calendar">
              Отвори календар <Icon name="right" size="sm" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
