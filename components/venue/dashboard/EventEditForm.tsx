"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/venue/shell/Icon";
import { ImageLightbox } from "./ImageLightbox";
import { MenuDetailModal } from "./MenuDetailModal";
import { Modal } from "./Modal";
import { PackageBuilder } from "./PackageBuilder";
import { MenuNumbersSection } from "./MenuNumbersSection";
import { KitchenTablesSection } from "./KitchenTablesSection";
import { ChangeBox } from "./ChangeBox";
import { EventSeatingOverlay } from "./EventSeatingOverlay";
import { MiniEventTablesTab } from "./MiniEventTablesTab";
import { MiniRoomTablesPicker } from "./MiniRoomTablesPicker";
import { checkSpaceViaApi } from "@/lib/venue/space-client";
import type { SpaceCheckInput } from "@/lib/venue/space";
import { getReservationForEvent } from "@/lib/venue/reservations";
import { PriceCalculator, type PerGuestPrice } from "@/components/venue/events/PriceCalculator";
import { priceComparison, totalMatchesPerGuest } from "@/lib/venue/price";
import { estimateNote, sentMeals } from "@/lib/menu-numbers";
import { internationalPhone } from "@/lib/couple/invite-share";
import {
  type EventDetail,
  type UpdateEventInput,
  type EventStatus,
  type EventType,
} from "@/lib/venue/events";
import {
  deleteEventViaApi,
  updateEventViaApi,
  updateEventContactInfoViaApi,
  updateEventFinanceViaApi,
  updateEventStatusViaApi,
  regenerateEventPasswordViaApi,
} from "@/lib/venue/events-client";
import { fetchMenuUsage } from "@/lib/venue/menu-usage-client";
import { fetchCustomMenuEnabled, saveCustomMenuViaApi } from "@/lib/venue/custom-menu-client";
import { LockedBanner } from "@/components/entitlements/LockedBanner";
import { EventOrganizersPanel } from "@/components/venue/dashboard/EventOrganizersPanel";
import { reportElevationRejected, useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { EVENT_TYPE_LABEL_MAX, STATUS_OPTIONS, TYPE_OPTIONS } from "@/lib/venue/event-display";
import {
  getShowcasePhotoUrl,
  listShowcasePhotos,
  type ShowcasePhoto,
} from "@/lib/venue/showcase";
import { addShowcasePhotoViaApi, deleteShowcasePhotoViaApi } from "@/lib/venue/showcase-client";
import {
  getEventUsername,
  generateRandomPassword,
} from "@/lib/venue/credentials";
import type { Room } from "@/lib/venue/rooms";
import { listMenuItems, type MenuItem, type MenuTemplate } from "@/lib/venue/menus";
import { confirmationMatches } from "@/lib/privacy/confirm";
import { parseCoupleContacts } from "@/lib/venue/event-contacts";
import { errorMessage } from "@/lib/venue/user-error";
import { fetchEventChanges, type EventChangesData } from "@/lib/venue/changes-client";
import { groupBySection, unseenChanges } from "@/lib/changes/rules";
import { todayIn } from "@/lib/date";
import { DEPOSIT_OVER_TOTAL_ERROR, PAID_BELOW_DEPOSIT_ERROR, depositExceedsTotal, paidBelowDeposit } from "@/lib/venue/event-finance";
import { TimeInput } from "@/components/shared/TimeInput";
import { EVENT_END_REQUIRED_ERROR, EVENT_START_REQUIRED_ERROR, endsNextDay } from "@/lib/venue/event-end";
import { DEFAULT_RSVP_DEADLINE_DAYS, effectiveRsvpDeadline, formatDeadline, rsvpDeadlineResets } from "@/lib/rsvp-deadline";
import { RETENTION_FACTS } from "@/lib/legal/facts";

function PrivateLoading({ failed, onRetry }: { failed: boolean; onRetry?: () => void }) {
  if (!failed) return <p className="ev-hint">Се вчитува...</p>;
  return (
    <p role="alert" className="ev-hint" style={{ color: "var(--bad)" }}>
      Податоците не можеа да се вчитаат.{" "}
      {onRetry ? (
        <button type="button" className="btn btn-ghost" onClick={onRetry}>
          Обиди се повторно
        </button>
      ) : null}
    </p>
  );
}

/** Shown before a new couple password is made (decision 8). */
const REGENERATE_WARNING = "Заедничката најава ќе биде одјавена од сите уреди. Организаторите со свој логин остануваат најавени.";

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
  const [showcasePhotos, setShowcasePhotos] = useState<ShowcasePhoto[] | null>(null);
  const [isUploadingShowcase, setIsUploadingShowcase] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [isLoadingUsername, setIsLoadingUsername] = useState(true);
  const [regeneratedPassword, setRegeneratedPassword] = useState<string | null>(null);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const { managerName, token: managerToken } = useManagerElevation();
  const router = useRouter();
  // Final review finding (venue-manager-staff-login Plan 2): this form let
  // unelevated staff fill out every field and only learned they lacked
  // permission from a 403 at submit time — every write action here now
  // disables the same way the existing readOnly (past-event) gate already
  // does, instead of surfacing that only after the fact.
  const canEdit = Boolean(managerName);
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
  const [regenerateError, setRegenerateError] = useState<string | null>(null);
  const [contactEmail, setContactEmail] = useState(event.contact_email ?? "");
  const [contactEmail2, setContactEmail2] = useState(event.contact_email_2 ?? "");
  const [contactPhone, setContactPhone] = useState(event.contact_phone ?? "");
  const [isSavingContact, setIsSavingContact] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [totalPrice, setTotalPrice] = useState(event.total_price !== null ? String(event.total_price) : "");
  const [depositPaid, setDepositPaid] = useState(event.deposit_paid !== null ? String(event.deposit_paid) : "");
  // 0187: everything received so far, the deposit included (empty: only the deposit).
  const [amountPaid, setAmountPaid] = useState(event.amount_paid != null ? String(event.amount_paid) : "");
  // 0182: the calculator's per-guest price behind the total, if it was priced that way.
  const [perGuest, setPerGuest] = useState<PerGuestPrice | null>(
    event.price_per_guest != null && event.contracted_guests != null ? { price: Number(event.price_per_guest), guests: event.contracted_guests } : null,
  );
  const [isSavingFinance, setIsSavingFinance] = useState(false);
  const [financeError, setFinanceError] = useState<string | null>(null);
  const [seatingRoom, setSeatingRoom] = useState<Room | null>(null);
  const [showMiniTables, setShowMiniTables] = useState(false);
  // DATA-006: erase this event's couple and guest data (typed confirmation).
  const [confirmingErase, setConfirmingErase] = useState(false);
  const [eraseConfirm, setEraseConfirm] = useState("");
  const [isErasing, setIsErasing] = useState(false);
  const [eraseError, setEraseError] = useState<string | null>(null);
  const canErase = confirmationMatches(eraseConfirm, event.couple_names);

  // Multi-menu: every menu on the event toggles, standard packages and the
  // event's own custom menu alike (taking the custom menu off deletes it).
  const [menuIds, setMenuIds] = useState<string[]>(event.menus.map((m) => m.id));
  // What this window saw when it opened: the save sends only the difference
  // from it, so a menu another tab added meanwhile is never dropped.
  const [seenMenuIds] = useState<string[]>(() => event.menus.map((m) => m.id));
  // A custom menu saved in this window before the refreshed event arrives:
  // kept selected so saving the form right away does not drop it.
  const [savedCustomMenu, setSavedCustomMenu] = useState<{ id: string; name: string; itemIds: string[] } | null>(null);
  const eventCustomMenu = event.menus.find((m) => m.isCustom) ?? null;
  const customMenu =
    savedCustomMenu && savedCustomMenu.id !== eventCustomMenu?.id
      ? { id: savedCustomMenu.id, name: savedCustomMenu.name, itemIds: savedCustomMenu.itemIds }
      : eventCustomMenu
        ? { id: eventCustomMenu.id, name: eventCustomMenu.name, itemIds: eventCustomMenu.items.map((i) => i.id) }
        : null;
  const extraMenus = [
    ...event.menus.filter((m) => !menuTemplates.some((t) => t.id === m.id)),
    ...(savedCustomMenu && !event.menus.some((m) => m.id === savedCustomMenu.id)
      ? [{ id: savedCustomMenu.id, name: savedCustomMenu.name, isCustom: true, items: [] }]
      : []),
  ];
  const menuName = (id: string) => menuTemplates.find((t) => t.id === id)?.name ?? extraMenus.find((m) => m.id === id)?.name;
  const [menuUsage, setMenuUsage] = useState<Record<string, number> | null>(null);
  const usageRequested = useRef(false);
  const [viewingMenuId, setViewingMenuId] = useState<string | null>(null);
  // Whether the plan includes the custom menu; null until known (manager only).
  const [customMenuEnabled, setCustomMenuEnabled] = useState<boolean | null>(null);
  // The dish pool for the custom-menu builder; null while it is closed.
  const [customMenuDishes, setCustomMenuDishes] = useState<MenuItem[] | null>(null);
  const [customMenuError, setCustomMenuError] = useState<string | null>(null);
  const removedMenuIds = event.menus.map((m) => m.id).filter((id) => !menuIds.includes(id));

  /** Menus added to / removed from the selection, relative to what the window saw
   * (a custom menu saved in this window counts as already present). */
  function diffMenus() {
    const seen = new Set(seenMenuIds);
    if (savedCustomMenu) seen.add(savedCustomMenu.id);
    const now = new Set(menuIds);
    return {
      added_menu_ids: [...now].filter((id) => !seen.has(id)),
      removed_menu_ids: [...seen].filter((id) => !now.has(id)),
    };
  }

  function toggleMenu(id: string) {
    const removing = menuIds.includes(id);
    setMenuIds(removing ? menuIds.filter((x) => x !== id) : [...menuIds, id]);
    if (removing && !usageRequested.current) {
      usageRequested.current = true;
      fetchMenuUsage(event.id, managerToken)
        .then(setMenuUsage)
        // No count available: the save itself is still safe, only the hint is lost.
        .catch(() => { usageRequested.current = false; });
    }
  }

  useEffect(() => {
    if (!canEdit || readOnly) return;
    let active = true;
    fetchCustomMenuEnabled(event.id, managerToken).then((enabled) => {
      if (active) setCustomMenuEnabled(enabled);
    });
    return () => {
      active = false;
    };
  }, [event.id, managerToken, canEdit, readOnly]);

  async function openCustomMenuBuilder() {
    setCustomMenuError(null);
    try {
      setCustomMenuDishes(await listMenuItems(venueId));
    } catch (err) {
      setCustomMenuError(errorMessage(err, "Не успеа вчитувањето на јадењата. Обидете се повторно."));
    }
  }

  async function refreshShowcasePhotos() {
    setShowcasePhotos(await listShowcasePhotos(event.id));
  }

  useEffect(() => {
    refreshShowcasePhotos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id]);

  useEffect(() => {
    setIsLoadingUsername(true);
    getEventUsername(event.id)
      .then(setUsername)
      .finally(() => setIsLoadingUsername(false));
  }, [event.id]);

  async function handleRegeneratePassword() {
    // Decision 8: a new password signs everyone out — say so first.
    if (!window.confirm(`${REGENERATE_WARNING}\nДа се генерира нова лозинка?`)) return;
    setRegenerateError(null);
    setIsRegenerating(true);
    try {
      const newPassword = generateRandomPassword();
      await regenerateEventPasswordViaApi(event.id, newPassword, managerToken);
      setRegeneratedPassword(newPassword);
    } catch (err) {
      setRegenerateError(
        errorMessage(err, "Не успеа генерирањето на нова лозинка. Обидете се повторно.")
      );
    } finally {
      setIsRegenerating(false);
    }
  }

  async function handleSaveContactInfo(e: React.FormEvent) {
    e.preventDefault();
    setContactError(null);
    // A21: the couple's email and phone stay required.
    const contacts = parseCoupleContacts({ contact_email: contactEmail, contact_phone: contactPhone, contact_email_2: contactEmail2 });
    if (!contacts.ok) {
      setContactError(contacts.error);
      return;
    }
    setIsSavingContact(true);
    try {
      await updateEventContactInfoViaApi(event.id, contacts.data, managerToken);
      onChanged();
    } catch (err) {
      setContactError(
        errorMessage(err, "Не успеа зачувувањето на контактот. Обидете се повторно.")
      );
    } finally {
      setIsSavingContact(false);
    }
  }

  // 0182: contracted vs final, from what is saved; final = the latest numbers' meals (estimate included,
  // marked), else the confirmed guests' meals. Children eating no meal are shown apart, not priced.
  const latestNumbers = event.menuNumbers.latest;
  const priceLine = priceComparison({
    perGuest: event.price_per_guest,
    contractedGuests: event.contracted_guests,
    finalMeals: latestNumbers
      ? sentMeals(latestNumbers)
      : event.confirmed_people != null
        ? event.confirmed_people - (event.confirmed_no_meal ?? 0)
        : null,
    estimated: latestNumbers?.estimate?.total ?? 0,
    noMeal: latestNumbers ? (latestNumbers.numbers.noMeal ?? 0) : (event.confirmed_no_meal ?? 0),
  });

  async function handleSaveFinance(e: React.FormEvent) {
    e.preventDefault();
    setFinanceError(null);
    if (depositExceedsTotal(totalPrice, depositPaid)) {
      setFinanceError(DEPOSIT_OVER_TOTAL_ERROR);
      return;
    }
    if (paidBelowDeposit(amountPaid, depositPaid)) {
      setFinanceError(PAID_BELOW_DEPOSIT_ERROR);
      return;
    }
    setIsSavingFinance(true);
    try {
      const total = totalPrice === "" ? null : Number(totalPrice);
      // A total typed over the calculator's no longer is price × guests: no per-guest comparison then.
      const keep = perGuest !== null && totalMatchesPerGuest(total, perGuest.price, perGuest.guests);
      await updateEventFinanceViaApi(event.id, {
        total_price: total,
        deposit_paid: depositPaid === "" ? null : Number(depositPaid),
        amount_paid: amountPaid === "" ? null : Number(amountPaid),
        price_per_guest: keep ? perGuest.price : null,
        contracted_guests: keep ? perGuest.guests : null,
      }, managerToken);
      onChanged();
    } catch (err) {
      setFinanceError(errorMessage(err, "Не успеа зачувувањето на финансиите. Обидете се повторно."));
    } finally {
      setIsSavingFinance(false);
    }
  }

  async function handleShowcaseUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setIsUploadingShowcase(true);
    try {
      await addShowcasePhotoViaApi(event.id, file, managerToken);
      await refreshShowcasePhotos();
    } catch (err) {
      setError(errorMessage(err, "Не успеа прикачувањето на фотографијата. Обидете се повторно."));
    } finally {
      setIsUploadingShowcase(false);
    }
  }

  async function handleShowcaseDelete(photoId: string) {
    setError(null);
    try {
      await deleteShowcasePhotoViaApi(event.id, photoId, managerToken);
      await refreshShowcasePhotos();
    } catch (err) {
      setError(errorMessage(err, "Не успеа бришењето на фотографијата. Обидете се повторно."));
    }
  }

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
      <p className="ev-hint" role="note" style={{ margin: "6px 0 0" }}>
        {`По откажувањето, пристапот на младенците се затвора најдоцна за ${RETENTION_FACTS.cancelledEventAccessDays} дена, а потоа нивните податоци и гостите се бришат. Избришан настан не може повторно да се отвори.`}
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
        ...diffMenus(),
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

  async function handleErasePersonalData(e: React.FormEvent) {
    e.preventDefault();
    if (!canErase) return;
    setEraseError(null);
    setIsErasing(true);
    try {
      const res = await fetch("/api/venue/privacy/erase-event", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(managerToken ? { "x-venue-manager-token": managerToken } : {}),
        },
        body: JSON.stringify({ event_id: event.id, confirm: eraseConfirm }),
      });
      if (!res.ok) {
        // A 403: the manager login is no longer valid — drop it everywhere.
        if (res.status === 403) reportElevationRejected();
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Не успеа бришењето на личните податоци.");
      }
      onChanged();
      onClose();
    } catch (err) {
      setEraseError(errorMessage(err, "Не успеа бришењето на личните податоци."));
      setIsErasing(false);
    }
  }

  const glanceRoomNames = event.room_ids
    .map((id) => rooms.find((r) => r.id === id)?.name)
    .filter((name): name is string => Boolean(name))
    .join(", ");

  return (
    <div className="ev-sections">
      <div className="modal-head ev-head">
        <h2>{event.couple_names}</h2>
        <div className="ev-head-actions">
          {readOnly ? (
            <span className="ev-hint">Настанот заврши</span>
          ) : !canEdit ? (
            <span className="ev-hint">Потребна е најава како менаџер за уредување</span>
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
            <span role="group" aria-label="Бришење на настанот" style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, fontSize: 13.5 }}>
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
          <span className="pill p-info">{`${event.guest_count_estimate} гости`}</span>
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
              {cancelWarning}
            </div>
          </div>
          {statusError ? <p role="alert" style={{ color: "var(--bad)", fontSize: 13.5, margin: "8px 0 0" }}>{statusError}</p> : null}
          {canEdit && status !== event.status ? (
            <button type="submit" className="btn btn-ghost" style={{ marginTop: 8 }} disabled={isSavingStatus}>
              {isSavingStatus ? "Се зачувува..." : "Зачувај статус"}
            </button>
          ) : null}
        </form>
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
                завршува следниот ден
              </p>
            ) : null}
          </div>

          <div className="ev-field">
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
            <ChangeBox eventId={event.id} section="guest_count" changes={guestCountChanges} canConfirm={canEdit} token={managerToken} onSeen={handleChangesSeen} />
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
              <p className="ev-hint" data-testid="rsvp-deadline-reset" style={{ margin: "4px 0 0", color: "var(--gold-text)" }}>
                Рокот за одговор е вратен на стандардниот — датумот на настанот е подоцна.
              </p>
            ) : null}
            <p className="ev-hint" style={{ margin: "4px 0 0" }}>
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
            {cancelWarning}
          </div>
          )}

          <div className="ev-field ev-field-wide ev-menus">
            <div className="ev-menus-head">
              <span className="lab-s" id="edit-menus-label">Мени</span>
              {menuIds.length > 0 ? (
                <span className="ev-hint">{menuIds.length === 1 ? "1 избрано" : `${menuIds.length} избрани`}</span>
              ) : null}
            </div>
            <div role="group" aria-labelledby="edit-menus-label" className="ev-menu-chips">
              {[...menuTemplates.map((t) => ({ id: t.id, name: t.name, isCustom: false })), ...extraMenus].map((menu) => {
                const on = menuIds.includes(menu.id);
                return (
                  <div key={menu.id} className={on ? "ev-menu-chip is-on" : "ev-menu-chip"}>
                    <button
                      type="button"
                      className="ev-menu-toggle"
                      aria-pressed={on}
                      disabled={locked}
                      onClick={() => toggleMenu(menu.id)}
                    >
                      <span className="ev-menu-box">
                        <Icon name="tick" size="sm" />
                      </span>
                      {menu.isCustom ? <Icon name="sparkles" size="sm" className="ev-menu-custom" /> : null}
                      {menu.name}
                    </button>
                    {on ? (
                      <button
                        type="button"
                        className="ev-menu-view"
                        title="Погледни мени"
                        onClick={() => setViewingMenuId(menu.id)}
                      >
                        <Icon name="eye" size="sm" />
                        <span className="sr-only">Погледни мени: {menu.name}</span>
                      </button>
                    ) : null}
                  </div>
                );
              })}
              {canEdit && !readOnly && customMenuEnabled !== false ? (
                <button type="button" className="ev-menu-add" onClick={openCustomMenuBuilder}>
                  {customMenu ? "Уреди сопствено мени" : "+ Сопствено мени"}
                </button>
              ) : null}
            </div>
            {menuTemplates.length === 0 && extraMenus.length === 0 ? (
              <p className="ev-hint">Без мени</p>
            ) : null}
            {canEdit && !readOnly && customMenuEnabled === false ? <LockedBanner audience="venue" /> : null}
            {customMenuError ? (
              <p role="alert" style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>{customMenuError}</p>
            ) : null}
            {removedMenuIds
              .filter((id) => (menuUsage?.[id] ?? 0) > 0)
              .map((id) => (
                <p key={id} role="status" className="ev-warn" style={{ margin: "6px 0 0" }}>
                  {menuName(id) ?? "Мени"}: {menuUsage?.[id]} гости го избрале ова мени — нивниот избор ќе се избрише
                </p>
              ))}
            {/* 0181: going from one menu to two, nobody's choice is guessed — the couple is told who has to choose. */}
            {event.menus.length === 1 && menuIds.length >= 2 ? (
              <p role="status" className="ev-warn" style={{ margin: "6px 0 0" }}>
                Гостите што веќе потврдиле ќе треба да изберат мени — парот ќе биде известен.
              </p>
            ) : null}
          </div>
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

        {error ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>{error}</p> : null}
      </form>

      {showMiniTables ? (
        <Modal title="Маси" onClose={() => setShowMiniTables(false)}>
          <MiniEventTablesTab eventId={event.id} />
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
        canConfirm={canEdit} token={managerToken} onChanged={handleNumbersChanged} />

      <KitchenTablesSection eventId={event.id} />

      {!canEdit ? null : (
      <fieldset className="ev-fieldset">
        <legend className="lab-s">Финансии</legend>
        {!privateLoaded ? (
          <PrivateLoading failed={privateFailed} onRetry={onRetryPrivate} />
        ) : (
          <form onSubmit={handleSaveFinance}>
            <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
              <div className="ev-form-grid">
                <div className="ev-field">
                  <label className="lab-s" htmlFor="edit-total-price">
                    Вкупна цена (МКД)
                  </label>
                  <input
                    id="edit-total-price"
                    className="fld"
                    type="number"
                    min={0}
                    step="0.01"
                    value={totalPrice}
                    onChange={(e) => setTotalPrice(e.target.value)}
                  />
                  <div style={{ marginTop: 6 }}>
                    <PriceCalculator
                      guestCount={Number(guestCount) || 0}
                      onApply={(value, calc) => {
                        setTotalPrice(String(value));
                        setPerGuest(calc ?? null);
                      }}
                    />
                  </div>
                  {priceLine ? (
                    <p className="ev-hint" data-testid="price-comparison" style={{ marginTop: 6 }}>
                      {priceLine}
                    </p>
                  ) : null}
                </div>
                <div className="ev-field">
                  <label className="lab-s" htmlFor="edit-deposit-paid">
                    Платен капар (МКД)
                  </label>
                  <input
                    id="edit-deposit-paid"
                    className="fld"
                    type="number"
                    min={0}
                    step="0.01"
                    value={depositPaid}
                    onChange={(e) => setDepositPaid(e.target.value)}
                  />
                </div>
                <div className="ev-field">
                  <label className="lab-s" htmlFor="edit-amount-paid">
                    Платено вкупно (МКД)
                  </label>
                  <input
                    id="edit-amount-paid"
                    className="fld"
                    type="number"
                    min={0}
                    step="0.01"
                    value={amountPaid}
                    placeholder={depositPaid || undefined}
                    onChange={(e) => setAmountPaid(e.target.value)}
                  />
                  <p className="ev-hint" style={{ margin: "4px 0 0" }}>
                    Со капарот. Празно: платен е само капарот.
                  </p>
                </div>
              </div>
            </fieldset>
            {financeError ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: "0 0 10px" }}>{financeError}</p> : null}
            {!canEdit ? null : (
              <button type="submit" className="btn btn-ghost" disabled={isSavingFinance}>
                {isSavingFinance ? "Се зачувува..." : "Зачувај финансии"}
              </button>
            )}
          </form>
        )}
      </fieldset>
      )}

      {!canEdit ? null : (
      <fieldset className={contactChanges.length > 0 ? "ev-fieldset ev-changed" : "ev-fieldset"}>
        <legend className="lab-s">Контакт на парот</legend>
        <ChangeBox eventId={event.id} section="contact" changes={contactChanges} canConfirm={canEdit} token={managerToken} onSeen={handleChangesSeen} />
        {!privateLoaded ? (
          <PrivateLoading failed={privateFailed} onRetry={onRetryPrivate} />
        ) : (
          <form onSubmit={handleSaveContactInfo}>
            <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
            <div className="ev-form-grid">
              <div className="ev-field">
                <input
                  className="fld"
                  type="email"
                  aria-label="Email на парот"
                  placeholder="Email на парот"
                  required
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                />
              </div>
              <div className="ev-field">
                <input
                  className="fld"
                  type="email"
                  aria-label="Втора е-пошта (по желба)"
                  placeholder="Втора е-пошта (по желба)"
                  value={contactEmail2}
                  onChange={(e) => setContactEmail2(e.target.value)}
                />
              </div>
              <div className="ev-field">
                <input
                  className="fld"
                  type="tel"
                  aria-label="Телефон на парот"
                  placeholder="Телефон на парот"
                  required
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                />
              </div>
            </div>
            {internationalPhone(contactPhone) ? (
              <div style={{ display: "flex", gap: 10, margin: "6px 0 0" }}>
                <a className="btn btn-ghost" href={`https://wa.me/${internationalPhone(contactPhone)}`} target="_blank" rel="noopener noreferrer">
                  WhatsApp
                </a>
                <a className="btn btn-ghost" href="viber://forward" target="_blank" rel="noopener noreferrer">
                  Viber
                </a>
              </div>
            ) : null}
            </fieldset>
            {contactError ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: "0 0 10px" }}>{contactError}</p> : null}
            {!canEdit ? null : (
              <button type="submit" className="btn btn-ghost" disabled={isSavingContact}>
                {isSavingContact ? "Се зачувува..." : "Зачувај контакт"}
              </button>
            )}
          </form>
        )}
      </fieldset>
      )}

      {/* 0220: a new event's shared login is a throwaway (shared-…) that is retired at once: nothing to show or regenerate. */}
      {username?.startsWith("shared-") ? null : (
      <fieldset className="ev-fieldset">
        <legend className="lab-s">Пристап за паровите</legend>
        <p style={{ fontSize: 13.5, margin: "0 0 8px" }}>
          Корисничко име: <b>{isLoadingUsername ? "Се вчитува..." : username}</b>
        </p>
        {regeneratedPassword ? (
          <p style={{ fontSize: 13.5, fontWeight: 700, color: "var(--gold-lo)", margin: "0 0 8px" }}>
            Нова лозинка (се прикажува само еднаш): {regeneratedPassword}
          </p>
        ) : null}
        {regenerateError ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: "0 0 8px" }}>{regenerateError}</p> : null}
        {!canEdit ? null : (
          <button type="button" onClick={handleRegeneratePassword} disabled={isRegenerating} className="btn btn-ghost">
            {isRegenerating ? "Се генерира..." : "Генерирај нова лозинка"}
          </button>
        )}
      </fieldset>
      )}

      <EventOrganizersPanel eventId={event.id} managerToken={managerToken} eventType={eventType} />

      <fieldset className="ev-fieldset">
        <legend className="lab-s">Фотографии за промоција</legend>
        {showcasePhotos === null ? (
          <p className="ev-hint">Се вчитува...</p>
        ) : showcasePhotos.length === 0 ? (
          <p className="ev-hint" style={{ marginBottom: 10 }}>Нема фотографии сè уште.</p>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            {showcasePhotos.map((photo) => {
              const url = getShowcasePhotoUrl(photo.photo_path);
              return (
                <div key={photo.id} style={{ position: "relative" }}>
                  <button type="button" onClick={() => setLightboxUrl(url)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="" style={{ width: 64, height: 64, borderRadius: 10, objectFit: "cover" }} />
                  </button>
                  {!canEdit ? null : (
                    <button
                      type="button"
                      onClick={() => handleShowcaseDelete(photo.id)}
                      aria-label="Отстрани фотографија"
                      className="sq"
                      style={{
                        position: "absolute",
                        top: -6,
                        right: -6,
                        width: 22,
                        height: 22,
                        color: "var(--bad)",
                        background: "var(--surface)",
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {!canEdit ? null : (
          <label className="btn btn-ghost" style={{ display: "inline-flex", cursor: "pointer" }}>
            <Icon name="plus" size="sm" />
            {isUploadingShowcase ? "Се прикачува..." : "Додади фотографија"}
            <input
              type="file"
              accept="image/*"
              onChange={handleShowcaseUpload}
              style={{ display: "none" }}
              disabled={isUploadingShowcase}
            />
          </label>
        )}
      </fieldset>

      {/* Unlike Финансии/Контакт (hidden entirely for plain staff), this one
          keeps a hint instead: erasure is a destructive, security-sensitive
          action, so staff should see it exists and why they can't use it,
          not have it vanish unexplained (security review finding).
          Gated on canEdit specifically, not the combined `locked` (which also
          folds in readOnly/past-event) — erase is deliberately still available
          on past events, same as deleting the whole event above. The server
          also requires manager elevation (app/api/venue/privacy/erase-event). */}
      <fieldset className="ev-fieldset">
        <legend className="lab-s">Лични податоци</legend>
        {!canEdit ? (
          <p className="ev-hint">Само менаџер или сопственик може да ги избрише личните податоци.</p>
        ) : confirmingErase ? (
          <form onSubmit={handleErasePersonalData}>
            <p className="ev-hint" style={{ margin: "0 0 8px" }}>
              Трајно се бришат гостите, белешките, буџетот, агендата, локациите, поканата, фотографиите и пристапот
              за паровите, како и контактот на славениците. Датумот, просториите и финансиите остануваат.
            </p>
            <div className="ev-field ev-field-wide" style={{ marginBottom: 10 }}>
              <label className="lab-s" htmlFor="erase-confirm">
                За потврда, внесете: <b>{event.couple_names}</b>
              </label>
              <input
                id="erase-confirm"
                className="fld"
                value={eraseConfirm}
                onChange={(e) => setEraseConfirm(e.target.value)}
                autoComplete="off"
              />
            </div>
            {eraseError ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: "0 0 10px" }}>{eraseError}</p> : null}
            <span style={{ display: "flex", gap: 8 }}>
              <button
                type="submit"
                className="btn btn-ghost"
                style={{ color: "var(--bad)" }}
                disabled={!canErase || isErasing}
              >
                {isErasing ? "Се брише..." : "Трајно избриши"}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setConfirmingErase(false);
                  setEraseConfirm("");
                  setEraseError(null);
                }}
                disabled={isErasing}
              >
                Откажи
              </button>
            </span>
          </form>
        ) : (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ color: "var(--bad)" }}
            onClick={() => setConfirmingErase(true)}
          >
            Избриши ги личните податоци за овој настан
          </button>
        )}
      </fieldset>

      {customMenuDishes ? (
        <Modal title="Сопствено мени" onClose={() => setCustomMenuDishes(null)} wide hideHeader>
          <PackageBuilder
            venueId={venueId}
            template={{ id: customMenu?.id ?? "", venue_id: venueId, name: customMenu?.name ?? "Сопствено мени", description: null }}
            initialItemIds={customMenu?.itemIds ?? []}
            items={customMenuDishes}
            allowDelete={false}
            onSave={async ({ name, itemIds }) => {
              const saved = await saveCustomMenuViaApi(event.id, { name, itemIds }, managerToken);
              setSavedCustomMenu({ id: saved.id, name, itemIds });
              setMenuIds((ids) => (ids.includes(saved.id) ? ids : [...ids, saved.id]));
            }}
            onClose={() => setCustomMenuDishes(null)}
            onChanged={onChanged}
          />
        </Modal>
      ) : null}

      {lightboxUrl ? (
        <ImageLightbox src={lightboxUrl} alt="" onClose={() => setLightboxUrl(null)} />
      ) : null}

      {viewingMenuId ? (
        <MenuDetailModal
          title={menuName(viewingMenuId) ?? "Мени"}
          items={menuTemplates.find((t) => t.id === viewingMenuId)?.items ?? event.menus.find((m) => m.id === viewingMenuId)?.items ?? []}
          onClose={() => setViewingMenuId(null)}
        />
      ) : null}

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
