"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { VENUE_READ_ONLY_MESSAGE } from "@/lib/venue/restriction";
import { countOf } from "@/lib/plural";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/venue/shell/Icon";
import { Modal } from "./Modal";
import { MenuNumbersSection } from "./MenuNumbersSection";
import { KitchenTablesSection } from "./KitchenTablesSection";
import { ChangeBox } from "./ChangeBox";
import { EventSeatingOverlay } from "./EventSeatingOverlay";
import { MiniEventTablesTab } from "./MiniEventTablesTab";
import { WrongDateFix, mayFixDate } from "./WrongDateFix";
import { MiniRoomTablesPicker } from "./MiniRoomTablesPicker";
import { EventContactSection } from "./EventContactSection";
import { EventFinanceSection } from "./EventFinanceSection";
import { EventErasePersonalData } from "./EventErasePersonalData";
import { EventCoupleLogin, useCoupleLogin } from "./EventCoupleLogin";
import { EventShowcasePhotos, ShowcaseLightbox, useShowcasePhotos } from "./EventShowcasePhotos";
import { EventCustomMenuBuilder, EventMenusField, EventMenuViewer, useEventMenus } from "./EventMenus";
import { checkSpaceViaApi } from "@/lib/venue/space-client";
import type { SpaceCheckInput } from "@/lib/venue/space";
import { getReservationForEvent } from "@/lib/venue/reservations";
import { estimateNote, sentMeals } from "@/lib/menu-numbers";
import {
  type EventDetail,
  type UpdateEventInput,
  type EventStatus,
  type EventType,
} from "@/lib/venue/events";
import {
  deleteEventViaApi,
  updateEventViaApi,
  updateEventStatusViaApi,
} from "@/lib/venue/events-client";
import { EventOrganizersPanel } from "@/components/venue/dashboard/EventOrganizersPanel";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { EVENT_TYPE_LABEL_MAX, STATUS_OPTIONS, TYPE_OPTIONS } from "@/lib/venue/event-display";
import type { Room } from "@/lib/venue/rooms";
import type { MenuItem, MenuTemplate } from "@/lib/venue/menus";
import { errorMessage } from "@/lib/venue/user-error";
import { fetchEventChanges, type EventChangesData } from "@/lib/venue/changes-client";
import { groupBySection, unseenChanges } from "@/lib/changes/rules";
import { todayIn } from "@/lib/date";
import { TimeInput } from "@/components/shared/TimeInput";
import { EVENT_END_REQUIRED_ERROR, EVENT_START_REQUIRED_ERROR, endsNextDay } from "@/lib/venue/event-end";
import { DEFAULT_RSVP_DEADLINE_DAYS, effectiveRsvpDeadline, formatDeadline, rsvpDeadlineResets } from "@/lib/rsvp-deadline";
import { RETENTION_FACTS } from "@/lib/legal/facts";
import { ManagerLoginButton } from "@/components/venue/shell/ManagerNote";

export function EventEditForm({
  event,
  venueId,
  rooms,
  menuTemplates,
  onClose,
  onChanged,
  readOnly = false,
  privateLoaded = true,
  privateFailed = false,
  onRetryPrivate,
}: {
  event: EventDetail;
  /** For loading the venue's dishes when building the event's custom menu. */
  venueId: string;
  rooms: Room[];
  menuTemplates: (MenuTemplate & { items: MenuItem[] })[];
  onClose: () => void;
  onChanged: () => void;
  /** True once the event has ended (decision 4: its end time, not midnight):
   * the couple's planning (details, halls, menus, seating, numbers) renders
   * disabled, while the status, finances and contact stay editable for a
   * manager. Deleting the event is still allowed either way — staff choice,
   * never automatic. */
  readOnly?: boolean;
  /** Whether `event` carries the manager-only contacts and money (0117).
   * False while they are still loading for a manager — the two sections
   * wait rather than show empty fields that a save would write back. */
  privateLoaded?: boolean;
  /** Loading them failed — say so and offer a retry instead of waiting forever. */
  privateFailed?: boolean;
  onRetryPrivate?: () => void;
}) {
  const [coupleNames, setCoupleNames] = useState(event.couple_names);
  const [eventDate, setEventDate] = useState(event.event_date);
  const [guestCount, setGuestCount] = useState(
    event.guest_count_estimate !== null ? String(event.guest_count_estimate) : ""
  );
  const [startTime, setStartTime] = useState(event.start_time?.slice(0, 5) ?? "");
  const [endTime, setEndTime] = useState(event.end_time?.slice(0, 5) ?? "");
  const [status, setStatus] = useState<EventStatus>(event.status);
  const [eventType, setEventType] = useState<EventType>(event.event_type);
  const [eventTypeLabel, setEventTypeLabel] = useState(event.event_type_label ?? "");
  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>(event.room_ids);
  // Decision 2: a mini event moved to another hall chooses its tables there
  // in the same save (only when it already had tables in the old one).
  const isMini = event.seating_mode === "mini";
  const newMiniRoomId =
    isMini && selectedRoomIds.length === 1 && !event.room_ids.includes(selectedRoomIds[0]) ? selectedRoomIds[0] : null;
  const [miniReservation, setMiniReservation] = useState<{ id: string; hasTables: boolean } | null | undefined>(undefined);
  const [newRoomTables, setNewRoomTables] = useState<{ roomId: string | null; ids: string[] }>({ roomId: null, ids: [] });
  const newRoomTableIds = newRoomTables.roomId === newMiniRoomId ? newRoomTables.ids : [];
  const needsNewTables = Boolean(newMiniRoomId && miniReservation?.hasTables);
  useEffect(() => {
    if (!newMiniRoomId || miniReservation !== undefined) return;
    let cancelled = false;
    getReservationForEvent(event.id)
      .then((r) => {
        if (!cancelled) setMiniReservation(r ? { id: r.id, hasTables: r.table_ids.length > 0 } : null);
      })
      .catch(() => {
        // Unknown: the save itself still says "Изберете маси во новата сала." when needed.
        if (!cancelled) setMiniReservation(null);
      });
    return () => {
      cancelled = true;
    };
  }, [newMiniRoomId, event.id, miniReservation]);
  const [seatingSelfEditEnabled, setSeatingSelfEditEnabled] = useState<boolean | null>(event.seating_self_edit_enabled);
  // 0180: empty follows the venue's "N days before the event".
  const [rsvpDeadline, setRsvpDeadline] = useState(event.rsvp_deadline ?? "");
  const deadlineDays = event.rsvp_deadline_days ?? DEFAULT_RSVP_DEADLINE_DAYS;
  // 0184: the event moved later and its own deadline (left as it was) now
  // falls before the new date's default — it goes back to the default.
  const deadlineReset = rsvpDeadlineResets({
    oldDate: event.event_date,
    newDate: eventDate,
    oldDeadline: event.rsvp_deadline ?? null,
    newDeadline: rsvpDeadline || null,
    defaultDays: deadlineDays,
  });
  const shownDeadline = deadlineReset ? "" : rsvpDeadline;
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const { managerName, token: managerToken } = useManagerElevation();
  const router = useRouter();
  // Final review finding (venue-manager-staff-login Plan 2): this form let
  // unelevated staff fill out every field and only learned they lacked
  // permission from a 403 at submit time — every write action here now
  // disables the same way the existing readOnly (past-event) gate already
  // does, instead of surfacing that only after the fact.
  // A read-only venue (decision 4): everything is shown, nothing is saved.
  const venueReadOnly = useReadOnly();
  const canEdit = Boolean(managerName) && !venueReadOnly;
  const locked = readOnly || !canEdit;
  // The couple's changes the venue has not seen; a failed load just shows no box.
  const [changesData, setChangesData] = useState<EventChangesData | null>(null);
  const [changesReload, setChangesReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchEventChanges(event.id, managerToken)
      .then((data) => {
        if (!cancelled) setChangesData(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [event.id, managerToken, changesReload]);
  const unseen = changesData
    ? groupBySection(unseenChanges(changesData.changes, "venue", changesData.seen, { eventDate: event.event_date, today: todayIn(), coupleFirstLoginAt: null }))
    : {};
  const guestCountChanges = unseen.guest_count ?? [];
  const contactChanges = unseen.contact ?? [];
  const numbersChanges = unseen.numbers ?? [];
  // After Видено: reload this window, the events list and the server-rendered
  // shell (the Настани badge counts what is unseen).
  function handleChangesSeen() {
    onChanged();
    setChangesReload((n) => n + 1);
    router.refresh();
  }
  function handleNumbersChanged() {
    onChanged();
    router.refresh();
  }
  const [seatingRoom, setSeatingRoom] = useState<Room | null>(null);
  const [showMiniTables, setShowMiniTables] = useState(false);


  const menus = useEventMenus({ event, venueId, menuTemplates, readOnly, onChanged });
  const showcase = useShowcasePhotos(event.id, setError);
  const login = useCoupleLogin(event.id);
  const privateDetails = { loaded: privateLoaded, failed: privateFailed, onRetry: onRetryPrivate };


  function toggleRoom(roomId: string) {
    // A mini event is in exactly one hall: picking another one moves it.
    setSelectedRoomIds((prev) =>
      isMini ? [roomId] : prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId]
    );
  }

  // Decision 3: no space at the new date, hours or halls — said before
  // saving. Only asked when one of those (or a reopened status) changed,
  // so an event already sharing its hall stays editable for anything else.
  // The database refuses the save anyway when there is no space.
  const inactive = (s: EventStatus) => s === "cancelled" || s === "completed";
  // 0232: said before saving a cancellation, since an erased event cannot be reopened.
  const cancelWarning =
    status === "cancelled" && event.status !== "cancelled" ? (
      <p className="ev-hint ev-field-wide" role="note">
        {`По откажувањето, пристапот на ${eventType === "wedding" ? "младенците" : "организаторите"} се затвора најдоцна за ${RETENTION_FACTS.cancelledEventAccessDays} дена, а потоа нивните податоци и гостите се бришат. Избришан настан не може повторно да се отвори.`}
      </p>
    ) : null;
  const sameRooms =
    selectedRoomIds.length === event.room_ids.length && selectedRoomIds.every((id) => event.room_ids.includes(id));
  // 0191: a new date, new hours or other halls need both times; an older
  // event without them stays editable for everything else.
  const whenWhereChanged =
    eventDate !== event.event_date ||
    (startTime || null) !== (event.start_time?.slice(0, 5) ?? null) ||
    (endTime || null) !== (event.end_time?.slice(0, 5) ?? null) ||
    !sameRooms;
  const slotChanged = whenWhereChanged || (inactive(event.status) && !inactive(status)) || newRoomTableIds.length > 0;
  const spaceInput: SpaceCheckInput | null =
    !locked && slotChanged && !inactive(status) && eventDate && selectedRoomIds.length > 0
      ? {
          kind: event.seating_mode,
          room_ids: selectedRoomIds,
          date: eventDate,
          start_time: startTime || null,
          end_time: endTime || null,
          table_ids: newRoomTableIds,
          exclude_event_id: event.id,
        }
      : null;
  const spaceKey = spaceInput ? JSON.stringify(spaceInput) : "";
  const [spaceConflict, setSpaceConflict] = useState<string | null>(null);
  useEffect(() => {
    if (!spaceKey) {
      setSpaceConflict(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      checkSpaceViaApi(JSON.parse(spaceKey), controller.signal)
        .then(setSpaceConflict)
        .catch(() => {
          if (!controller.signal.aborted) setSpaceConflict(null);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [spaceKey]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (whenWhereChanged && !startTime) {
      setError(EVENT_START_REQUIRED_ERROR);
      return;
    }
    if (whenWhereChanged && !endTime) {
      setError(EVENT_END_REQUIRED_ERROR);
      return;
    }
    if (needsNewTables && newRoomTableIds.length === 0) {
      setError("Изберете маси во новата сала.");
      return;
    }
    setIsSubmitting(true);
    try {
      // Asked once more right before saving; if asking fails, the database still decides.
      if (spaceInput) {
        const conflict = await checkSpaceViaApi(spaceInput).catch(() => null);
        setSpaceConflict(conflict);
        if (conflict) {
          setError(conflict);
          return;
        }
      }
      const input: UpdateEventInput = {
        couple_names: coupleNames,
        event_date: eventDate,
        start_time: startTime || null,
        end_time: endTime || null,
        status,
        event_type: eventType,
        event_type_label: eventType === "other" ? eventTypeLabel.trim() || null : null,
        guest_count_estimate: guestCount === "" ? null : Number(guestCount),
        room_ids: selectedRoomIds,
        seating_self_edit_enabled: seatingSelfEditEnabled,
        rsvp_deadline: shownDeadline || null,
        ...menus.diffMenus(),
        ...(newMiniRoomId && newRoomTableIds.length > 0 ? { table_ids: newRoomTableIds } : {}),
      };
      await updateEventViaApi(event.id, input, managerToken);
      onChanged();
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Не успеа зачувувањето на промените. Обидете се повторно."));
    } finally {
      setIsSubmitting(false);
    }
  }

  // Decision 4: after the event only the status is saved from here (the
  // rest of the form is the couple's planning, closed by now).
  const [isSavingStatus, setIsSavingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  async function handleSaveStatus(e: React.FormEvent) {
    e.preventDefault();
    setStatusError(null);
    setIsSavingStatus(true);
    try {
      await updateEventStatusViaApi(event.id, status, managerToken);
      onChanged();
    } catch (err) {
      setStatusError(errorMessage(err, "Не успеа зачувувањето на статусот. Обидете се повторно."));
    } finally {
      setIsSavingStatus(false);
    }
  }

  async function handleDelete() {
    setError(null);
    setIsDeleting(true);
    try {
      await deleteEventViaApi(event.id, managerToken);
      onChanged();
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Не успеа бришењето на настанот. Обидете се повторно."));
      setIsDeleting(false);
    }
  }

  const glanceRoomNames = event.room_ids
    .map((id) => rooms.find((r) => r.id === id)?.name)
    .filter((name): name is string => Boolean(name))
    .join(", ");

  // A sentence beside the name would squeeze it to a few letters or run out of
  // the window, so these states get the row below the name.
  const headHasNote = confirmingDelete || (!readOnly && !canEdit);

  return (
    <div className="ev-sections">
      <div className={`modal-head ev-head${headHasNote ? " has-note" : ""}`}>
        <h2>{event.couple_names}</h2>
        <div className="ev-head-actions">
          {readOnly ? (
            <span className="ev-hint">Настанот заврши</span>
          ) : !canEdit ? (
            venueReadOnly ? (
              <span className="ev-hint">{VENUE_READ_ONLY_MESSAGE}</span>
            ) : (
              <>
                <span className="ev-hint">Потребна е најава како менаџер за уредување</span>
                <ManagerLoginButton />
              </>
            )
          ) : (
            <button
              className="btn btn-gold"
              type="submit"
              form="event-edit-form"
              disabled={isSubmitting || isDeleting}
            >
              {isSubmitting ? "Се зачувува..." : "Зачувај промени"}
            </button>
          )}

          {confirmingDelete ? (
            <span role="group" aria-label="Бришење на настанот" style={{ flex: "1 1 100%", display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, fontSize: "var(--fs-md)" }}>
              {/* Group A task 4: deleting is for good; cancelling (status) keeps the record. */}
              {`Да се избрише засекогаш „${event.couple_names}“, со гостите, менијата и сите податоци? Ова не може да се врати. За да остане запис, наместо тоа сменете го статусот во „Откажан“.`}
              <button
                type="button"
                onClick={handleDelete}
                disabled={isDeleting}
                className="btn btn-ghost"
                style={{ color: "var(--bad)" }}
              >
                {isDeleting ? "Се брише..." : "Да, избриши засекогаш"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={isDeleting}
                className="btn btn-ghost"
              >
                Откажи
              </button>
            </span>
          ) : canEdit ? (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="btn btn-ghost"
              style={{ color: "var(--bad)" }}
            >
              <Icon name="trash" size="sm" /> Избриши настан
            </button>
          ) : null}
        </div>

        <button onClick={onClose} aria-label="Затвори" className="modal-close">
          <Icon name="x" size="sm" />
        </button>
      </div>

      <div className="ev-glance">
        {event.guest_count_estimate != null ? (
          <span className="pill p-info">{`${countOf(event.guest_count_estimate, "гостин", "гости")}`}</span>
        ) : null}
        {glanceRoomNames ? <span className="pill p-info">{glanceRoomNames}</span> : null}
        {event.menuNumbers.latest ? (
          <span className="pill p-info">
            {`${sentMeals(event.menuNumbers.latest)} порции мени`}
            {event.menuNumbers.latest.estimate ? ` (${estimateNote(event.menuNumbers.latest.estimate.total)})` : ""}
          </span>
        ) : null}
        {event.menuNumbers.latest?.allergySummary ? (
          <span className="pill p-warn ev-glance-note" title={event.menuNumbers.latest.allergySummary}>
            {`Алергии: ${event.menuNumbers.latest.allergySummary}`}
          </span>
        ) : null}
      </div>

      {readOnly ? (
        <form onSubmit={handleSaveStatus} className="ev-fieldset" aria-label="Статус по настанот">
          <p className="ev-hint" style={{ margin: "0 0 8px" }}>
            Настанот заврши: гостите, седењето и менијата повеќе не се менуваат. Статусот, финансиите и контактот можете
            да ги менувате.
          </p>
          <div className="ev-form-grid">
            <div className="ev-field">
              <label className="lab-s" htmlFor="edit-status">
                Статус
              </label>
              <select
                id="edit-status"
                className="fld"
                value={status}
                disabled={!canEdit}
                onChange={(e) => setStatus(e.target.value as EventStatus)}
              >
                {STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            {cancelWarning}
          </div>
          {statusError ? <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "8px 0 0" }}>{statusError}</p> : null}
          {canEdit && status !== event.status ? (
            <button type="submit" className="btn btn-ghost" style={{ marginTop: 8 }} disabled={isSavingStatus}>
              {isSavingStatus ? "Се зачувува..." : "Зачувај статус"}
            </button>
          ) : null}
        </form>
      ) : null}

      {readOnly && canEdit && managerToken && privateLoaded && mayFixDate(event) ? (
        <WrongDateFix event={event} managerToken={managerToken} onChanged={onChanged} onClose={onClose} />
      ) : null}

      <form id="event-edit-form" onSubmit={handleSave} className="ev-form">
        {!event.end_time && !readOnly ? (
          <p role="status" className="ev-warn" data-testid="end-time-missing" style={{ margin: "0 0 10px" }}>
            Додадете крај на настанот за салата да биде правилно зафатена.
          </p>
        ) : null}
        <fieldset className="ev-form-grid" disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="ev-field ev-field-wide">
            <label className="lab-s" htmlFor="edit-couple-names">
              Имиња на славениците <span className="req">*</span>
            </label>
            <input
              id="edit-couple-names"
              className="fld"
              value={coupleNames}
              onChange={(e) => setCoupleNames(e.target.value)}
              required
            />
          </div>

          <div className="ev-field">
            <label className="lab-s" htmlFor="edit-event-date">
              Датум <span className="req">*</span>
            </label>
            <input
              id="edit-event-date"
              className="fld"
              type="date"
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              required
            />
          </div>

          <div className="ev-field">
            <label className="lab-s" htmlFor="edit-start-time">
              Почеток <span className="req">*</span>
            </label>
            <TimeInput id="edit-start-time" className="fld" value={startTime} onChange={setStartTime} />
          </div>

          <div className="ev-field">
            <label className="lab-s" htmlFor="edit-end-time">
              Крај <span className="req">*</span>
            </label>
            <TimeInput id="edit-end-time" className="fld" value={endTime} onChange={setEndTime} />
            {endsNextDay(startTime, endTime) ? (
              <p className="ev-hint" data-testid="ends-next-day">
                Завршува следниот ден
              </p>
            ) : null}
          </div>

          <div className="ev-field ev-field-two">
            <label className="lab-s" htmlFor="edit-event-type">
              Вид на настан
            </label>
            <select
              id="edit-event-type"
              className="fld"
              value={eventType}
              onChange={(e) => setEventType(e.target.value as EventType)}
            >
              {TYPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {eventType === "other" ? (
            <div className="ev-field">
              <label className="lab-s" htmlFor="edit-event-type-label">
                Каков настан?
              </label>
              <input
                id="edit-event-type-label"
                className="fld"
                value={eventTypeLabel}
                onChange={(e) => setEventTypeLabel(e.target.value)}
                placeholder="пр. Прослава за 20 години брак"
                maxLength={EVENT_TYPE_LABEL_MAX}
              />
            </div>
          ) : null}

          <div className={guestCountChanges.length > 0 ? "ev-field ev-changed" : "ev-field"}>
            <ChangeBox eventId={event.id} section="guest_count" changes={guestCountChanges} canConfirm={Boolean(managerName)} token={managerToken} onSeen={handleChangesSeen} />
            <label className="lab-s" htmlFor="edit-guest-count">
              Број на гости
            </label>
            <input
              id="edit-guest-count"
              className="fld"
              type="number"
              min={0}
              value={guestCount}
              onChange={(e) => setGuestCount(e.target.value)}
            />
          </div>

          <div className="ev-field">
            <label className="lab-s" htmlFor="edit-rsvp-deadline">
              Рок за одговор на гостите
            </label>
            <input
              id="edit-rsvp-deadline"
              className="fld"
              type="date"
              max={eventDate || undefined}
              value={shownDeadline}
              onChange={(e) => setRsvpDeadline(e.target.value)}
            />
            {deadlineReset ? (
              <p className="ev-hint" data-testid="rsvp-deadline-reset" style={{ color: "var(--gold-text)" }}>
                Рокот за одговор е вратен на стандардниот - датумот на настанот е подоцна.
              </p>
            ) : null}
            <p className="ev-hint">
              {shownDeadline
                ? `Гостите можат да одговорат до ${formatDeadline(shownDeadline)}.`
                : eventDate
                  ? `Празно: ${deadlineDays} дена пред настанот (${formatDeadline(effectiveRsvpDeadline(eventDate, null, deadlineDays))}), според Поставки.`
                  : `Празно: ${deadlineDays} дена пред настанот, според Поставки.`}
            </p>
          </div>

          {readOnly ? null : (
          <div className="ev-field">
            <label className="lab-s" htmlFor="edit-status">
              Статус
            </label>
            <select
              id="edit-status"
              className="fld"
              value={status}
              onChange={(e) => setStatus(e.target.value as EventStatus)}
            >
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          )}
          {readOnly ? null : cancelWarning}

          <EventMenusField menus={menus} />
        </fieldset>

        {/* Not disabled as a whole: the room checkboxes lock like every other
            field, but "Отвори седење" stays open to everyone — staff and past
            events get the plan look-only (VenueEventSeating). */}
        <fieldset className="ev-fieldset">
          <legend className="lab-s">Простории</legend>
          <div className="ev-room-list">
            {rooms.length === 0 ? (
              <p className="ev-hint">Нема дефинирани простории за овој локал.</p>
            ) : (
              // 0190: an archived hall only while this event is already in it.
              rooms.filter((room) => !room.archived_at || event.room_ids.includes(room.id)).map((room) => {
                const isChecked = selectedRoomIds.includes(room.id);
                // Only a room already attached to the event has a seating layout
                // to open — a room just checked in this unsaved edit doesn't
                // exist in event_layout_elements yet.
                const canEditSeating = event.room_ids.includes(room.id);
                return (
                  <div key={room.id} className="ev-room-row-head">
                    <label className="ev-check" htmlFor={`edit-room-${room.id}`}>
                      <input
                        id={`edit-room-${room.id}`}
                        type="checkbox"
                        checked={isChecked}
                        disabled={locked}
                        onChange={() => toggleRoom(room.id)}
                      />
                      {room.archived_at ? `${room.name} (архивирана)` : room.name}
                    </label>
                    {canEditSeating && isMini ? (
                      <button type="button" className="ev-room-toggle" onClick={() => setShowMiniTables(true)}>
                        <Icon name="tables" size="sm" />
                        Маси
                      </button>
                    ) : canEditSeating ? (
                      <button
                        type="button"
                        className="ev-room-toggle"
                        onClick={() => setSeatingRoom(room)}
                      >
                        <Icon name="tables" size="sm" />
                        Отвори седење
                      </button>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
          {needsNewTables && newMiniRoomId ? (
            <MiniRoomTablesPicker
              roomId={newMiniRoomId}
              roomName={rooms.find((r) => r.id === newMiniRoomId)?.name ?? ""}
              date={eventDate}
              startTime={startTime}
              endTime={endTime || null}
              excludeReservationId={miniReservation?.id ?? null}
              selected={newRoomTableIds}
              onChange={(ids) => setNewRoomTables({ roomId: newMiniRoomId, ids })}
              disabled={locked}
            />
          ) : null}
          {spaceConflict && error !== spaceConflict ? (
            <p role="alert" className="ev-warn" data-testid="space-conflict" style={{ margin: "6px 0 0" }}>
              {spaceConflict}
            </p>
          ) : null}
        </fieldset>

        {event.seating_mode === "full" ? (
          <fieldset className="ev-fieldset" disabled={locked}>
            <legend className="lab-s">Самостојно уредување на седење (пар)</legend>
            <div className="ev-form-grid">
              <div className="ev-field">
                <select
                  className="fld"
                  value={seatingSelfEditEnabled === null ? "venue" : seatingSelfEditEnabled ? "on" : "off"}
                  onChange={(e) => setSeatingSelfEditEnabled(e.target.value === "venue" ? null : e.target.value === "on")}
                >
                  <option value="venue">Следи поставка на локалот</option>
                  <option value="on">Вклучено за овој настан</option>
                  <option value="off">Исклучено за овој настан</option>
                </select>
              </div>
            </div>
            <p className="ev-hint">Кога е исклучено, парот гледа само преглед на тековниот распоред.</p>
          </fieldset>
        ) : null}

        {error ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{error}</p> : null}
      </form>

      {showMiniTables ? (
        <Modal title="Маси" onClose={() => setShowMiniTables(false)}>
          <MiniEventTablesTab eventId={event.id} ended={readOnly} />
        </Modal>
      ) : null}

      <MenuNumbersSection
        eventId={event.id}
        menuNumbers={event.menuNumbers}
        eventDate={event.event_date}
        ended={readOnly}
        createdAt={event.created_at}
        menus={event.menus}
        menuChoicePending={event.menuChoicePending ?? 0}
        lastReminderAt={changesData?.lastReminderAt ?? null}
        // Contacts are manager-only: plain staff never get the phone.
        couplePhone={canEdit && privateLoaded ? event.contact_phone : null}
        numbersChanges={numbersChanges}
        onChangesSeen={handleChangesSeen}
        canConfirm={Boolean(managerName)} token={managerToken} onChanged={handleNumbersChanged} />

      <KitchenTablesSection eventId={event.id} />

      <EventFinanceSection event={event} guestCount={guestCount} privateDetails={privateDetails} onChanged={onChanged} />

      <EventContactSection event={event} changes={contactChanges} privateDetails={privateDetails} onChanged={onChanged} onChangesSeen={handleChangesSeen} />

      <EventCoupleLogin login={login} />

      <EventOrganizersPanel eventId={event.id} managerToken={managerToken} eventType={eventType} />

      <EventShowcasePhotos showcase={showcase} />

      <EventErasePersonalData eventId={event.id} coupleNames={event.couple_names} onChanged={onChanged} onClose={onClose} />

      <EventCustomMenuBuilder menus={menus} />

      <ShowcaseLightbox showcase={showcase} />

      <EventMenuViewer menus={menus} />

      {seatingRoom ? (
        <EventSeatingOverlay
          eventId={event.id}
          eventName={event.couple_names}
          room={seatingRoom}
          venueId={venueId}
          pastEvent={readOnly}
          guestCountEstimate={event.guest_count_estimate}
          onClose={() => setSeatingRoom(null)}
        />
      ) : null}
    </div>
  );
}
