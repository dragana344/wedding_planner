"use client";

import { useEffect, useRef, useState } from "react";
import { totalMatchesPerGuest } from "@/lib/venue/price";
import { countEventsByDate, listFullyBookedDatesByRoom } from "@/lib/venue/events";
import { checkSpaceViaApi } from "@/lib/venue/space-client";
import type { SpaceCheckInput } from "@/lib/venue/space";
import { monthRange } from "@/lib/venue/calendar-grid";
import { createEventViaApi, fetchNewEventCustomMenuEnabled } from "@/lib/venue/events-client";
import { listMenuItems, type MenuItem } from "@/lib/venue/menus";
import { Modal } from "@/components/venue/dashboard/Modal";
import { PackageBuilder } from "@/components/venue/dashboard/PackageBuilder";
import { eventTypeLabel, normalizeEventTypeLabel } from "@/lib/venue/event-display";
import { todayIn } from "@/lib/date";
import { parseCoupleContacts } from "@/lib/venue/event-contacts";
import { Icon } from "@/components/venue/shell/Icon";
import { MenuFlipModal } from "./MenuFlipModal";
import type { Room } from "@/lib/venue/rooms";
import type { EventType, EventStatus } from "@/lib/venue/events";
import { errorMessage } from "@/lib/venue/user-error";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { useFeatureLocked } from "@/components/shared/LockedFeaturesContext";
import {
  initialWizardState,
  nameChanged,
  validateStep,
  wizardOrganizers,
  contactFromOrganizers,
  emptyOrganizerDraft,
  wizardWho,
  wizardStepTitles,
  WIZARD_STEP_COUNT,
  type WizardState,
  type SeatingMode,
} from "@/lib/venue/event-wizard";
import { transliterateToSlug } from "@/lib/venue/transliterate";
import {
  EventTypeStep,
  SeatingModeStep,
  NameStep,
  DateTimeStep,
  GuestsStep,
  RoomsStep,
  MenuStep,
  PriceStep,
  CredentialsStep,
  ContactStep,
  type OrganizerFieldsValue,
  type MenuTemplateWithItems,
} from "./EventWizardSteps";
import { EventWizardPreview } from "./EventWizardPreview";
import { EventWizardSuccess } from "./EventWizardSuccess";
import { EventRoomLayoutModal } from "./EventRoomLayoutModal";
import { SprigIcon } from "@/components/seating/couple-icons";
import type { SnapshotElement } from "@/lib/venue/room-presets";

/** How long the type grid pauses on the picked card before auto-advancing, so the selection reads as a deliberate click, not a jump-cut. */
const TYPE_SELECT_ADVANCE_DELAY_MS = 240;

/** "Како да ги контактираме?", the last step. */
const CONTACT_STEP = 9;

export function NewEventWizard({
  venueId,
  rooms,
  menuTemplates,
  onCreated,
  initialRoomIds,
}: {
  venueId: string;
  rooms: Room[];
  menuTemplates: MenuTemplateWithItems[];
  onCreated: () => void;
  /** Halls picked before the wizard opened (e.g. `?room=` from the dashboard). */
  initialRoomIds?: string[];
}) {
  const requestedRoomIds = (initialRoomIds ?? []).filter((id) => rooms.some((r) => r.id === id));
  // A single-hall venue has nothing to choose, so its one room starts picked
  // the same way the previous single-page form pre-checked it.
  const presetRoomIds = requestedRoomIds.length > 0 ? requestedRoomIds : rooms.length === 1 ? [rooms[0].id] : [];
  const [wizard, setWizard] = useState<WizardState>(() => initialWizardState(presetRoomIds));
  const [step, setStep] = useState(0);
  const [maxStepReached, setMaxStepReached] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [created, setCreated] = useState<{ username: string; password: string }[] | null>(null);
  const [viewingMenuIndex, setViewingMenuIndex] = useState<number | null>(null);
  // Whether the plan includes the custom menu; null until known.
  const [customMenuEnabled, setCustomMenuEnabled] = useState<boolean | null>(null);
  // The dish pool for the custom-menu builder; null while it is closed.
  const [customMenuDishes, setCustomMenuDishes] = useState<MenuItem[] | null>(null);
  const [customMenuError, setCustomMenuError] = useState<string | null>(null);
  // The room currently resolving its starting layout (Modal open), or null.
  const [layoutRoomId, setLayoutRoomId] = useState<string | null>(null);
  // A mini event, or a package without seating, has no table plan of its own: the hall's stays, so none is asked for.
  const seatingLocked = useFeatureLocked("seating");
  const ownLayouts = wizard.seatingMode === "full" && !seatingLocked;
  // roomId -> dates, in the date-step calendar's currently visible month,
  // where that room already has a full-capacity event — advisory ring-out
  // only. Rooms aren't picked yet at the date step (it comes first), so
  // this covers the whole venue's rooms rather than a selection.
  const [bookedDatesByRoom, setBookedDatesByRoom] = useState<Record<string, string[]>>({});
  const [calendarMonth, setCalendarMonth] = useState<[number, number] | null>(null);
  // date -> how many events the venue already has that day (any room), for the calendar's dots.
  const [eventCountsByDate, setEventCountsByDate] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!calendarMonth) return;
    let cancelled = false;
    const [fromDate, toDate] = monthRange(calendarMonth[0], calendarMonth[1]);
    countEventsByDate(venueId, fromDate, toDate)
      .then((counts) => {
        if (!cancelled) setEventCountsByDate(counts);
      })
      .catch(() => {
        if (!cancelled) setEventCountsByDate({});
      });
    return () => {
      cancelled = true;
    };
  }, [calendarMonth, venueId]);
  function handleCalendarMonthChange(year: number, month: number) {
    setCalendarMonth([year, month]);
  }
  useEffect(() => {
    if (!calendarMonth || rooms.length === 0) {
      setBookedDatesByRoom({});
      return;
    }
    let cancelled = false;
    const [fromDate, toDate] = monthRange(calendarMonth[0], calendarMonth[1]);
    listFullyBookedDatesByRoom(rooms.map((r) => r.id), fromDate, toDate)
      .then((byRoom) => {
        if (!cancelled) setBookedDatesByRoom(byRoom);
      })
      .catch(() => {
        if (!cancelled) setBookedDatesByRoom({});
      });
    return () => {
      cancelled = true;
    };
  }, [calendarMonth, rooms]);

  // Decision 3: whether the chosen halls are free for the chosen hours —
  // asked whenever date, times, halls or the kind of event change, shown
  // before saving. The database refuses the create anyway when there is no
  // space (e.g. someone booked the hall in the meantime).
  const [spaceConflict, setSpaceConflict] = useState<string | null>(null);
  const spaceInput: SpaceCheckInput | null = wizard.date && wizard.roomIds.length > 0
    ? {
        kind: wizard.seatingMode ?? "full",
        room_ids: wizard.roomIds,
        date: wizard.date,
        start_time: wizard.startTime || null,
        end_time: wizard.endTime || null,
      }
    : null;
  const spaceKey = spaceInput ? JSON.stringify(spaceInput) : "";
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

  function toggleMenu(menuTemplateId: string) {
    update({
      menuTemplateIds: wizard.menuTemplateIds.includes(menuTemplateId)
        ? wizard.menuTemplateIds.filter((id) => id !== menuTemplateId)
        : [...wizard.menuTemplateIds, menuTemplateId],
    });
  }

  function toggleRoom(roomId: string) {
    const turningOn = !wizard.roomIds.includes(roomId);
    update({
      roomIds:
        wizard.seatingMode === "mini"
          ? turningOn
            ? [roomId]
            : []
          : turningOn
            ? [...wizard.roomIds, roomId]
            : wizard.roomIds.filter((id) => id !== roomId),
      // Dropping a room drops its resolved layout too; a freshly picked one
      // gets auto-offered the layout resolver by the effect below.
      roomLayouts:
        wizard.seatingMode === "mini"
          ? wizard.roomLayouts
          : turningOn
            ? wizard.roomLayouts
            : Object.fromEntries(Object.entries(wizard.roomLayouts).filter(([id]) => id !== roomId)),
    });
  }

  function handleRoomLayoutResolved(roomId: string, elements: SnapshotElement[]) {
    update({ roomLayouts: { ...wizard.roomLayouts, [roomId]: elements } });
    setLayoutRoomId(null);
  }

  // Each selected full-capacity room gets offered the layout resolver
  // exactly once — whether it was manually toggled on here, or came
  // pre-checked (a single-hall venue's convenience pre-select). Closing
  // without resolving must not re-trigger it; the room's own "Избери
  // распоред"/"Промени" button still opens it again on request.
  const autoOfferedRoomsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (step !== 5 || !ownLayouts) return;
    const unresolved = wizard.roomIds.find((id) => !wizard.roomLayouts[id] && !autoOfferedRoomsRef.current.has(id));
    if (unresolved) {
      autoOfferedRoomsRef.current.add(unresolved);
      setLayoutRoomId(unresolved);
    }
  }, [step, ownLayouts, wizard.roomIds, wizard.roomLayouts]);
  const { token: managerToken } = useManagerElevation();

  useEffect(() => {
    let active = true;
    fetchNewEventCustomMenuEnabled(managerToken).then((enabled) => {
      if (active) setCustomMenuEnabled(enabled);
    });
    return () => {
      active = false;
    };
  }, [managerToken]);

  async function openCustomMenuBuilder() {
    setCustomMenuError(null);
    try {
      setCustomMenuDishes(await listMenuItems(venueId));
    } catch (err) {
      setCustomMenuError(errorMessage(err, "Не успеа вчитувањето на јадењата. Обидете се повторно."));
    }
  }

  function update(patch: Partial<WizardState>) {
    setWizard((prev) => ({ ...prev, ...patch }));
  }

  // The first organizer's fields live on the wizard state itself (orgName, username, ...).
  function updateFirstOrganizer(patch: Partial<OrganizerFieldsValue>) {
    setWizard((prev) => {
      const next: Partial<WizardState> = {};
      if (patch.fullName !== undefined) {
        next.orgName = patch.fullName;
        // The username follows the name until the venue edits it by hand.
        if (!prev.usernameTouched && patch.username === undefined) next.username = transliterateToSlug(patch.fullName);
      }
      if (patch.email !== undefined) next.orgEmail = patch.email;
      if (patch.phone !== undefined) next.orgPhone = patch.phone;
      if (patch.party !== undefined) next.orgParty = patch.party;
      if (patch.username !== undefined) next.username = patch.username;
      if (patch.usernameTouched !== undefined) next.usernameTouched = patch.usernameTouched;
      if (patch.password !== undefined) next.password = patch.password;
      return { ...prev, ...next };
    });
  }

  function updateSecondOrganizer(patch: Partial<OrganizerFieldsValue>) {
    setWizard((prev) => {
      if (!prev.organizer2) return prev;
      const next = { ...prev.organizer2, ...patch };
      if (patch.fullName !== undefined && !prev.organizer2.usernameTouched && patch.username === undefined) {
        next.username = transliterateToSlug(patch.fullName);
      }
      return { ...prev, organizer2: next };
    });
  }

  // What the contact step last copied from the organizers: a field edited by hand is kept.
  const copiedContact = useRef<ReturnType<typeof contactFromOrganizers> | null>(null);

  function resetWizard() {
    copiedContact.current = null;
    setWizard(initialWizardState(presetRoomIds));
    setStep(0);
    setMaxStepReached(0);
    setError(null);
    setCreated(null);
  }

  function goToStep(target: number) {
    if (target > step) {
      for (let i = step; i < target; i++) {
        const stepError = validateStep(i, wizard, undefined, ownLayouts);
        if (stepError) {
          if (i !== step) setStep(i);
          setError(stepError);
          return;
        }
      }
    }
    if (target === CONTACT_STEP) {
      const contact = contactFromOrganizers(wizard, copiedContact.current);
      copiedContact.current = contact;
      update({ contactEmail: contact.email, contactEmail2: contact.email2, contactPhone: contact.phone });
    }
    setStep(target);
    setMaxStepReached((m) => Math.max(m, target));
    setError(null);
  }

  // The short pause after picking a type; cleared if the wizard closes first.
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
  }, []);

  function selectType(type: EventType) {
    update({ type });
    // "Друго" waits for its own name (or a plain Продолжи) instead of moving on.
    if (type === "other") {
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
      return;
    }
    // Picking a type always satisfies step 0, so this skips goToStep's
    // validation loop deliberately — that loop reads `wizard` from this
    // render's closure, which setTimeout would otherwise read back stale
    // (still `type: null`) once it actually fires.
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    advanceTimer.current = setTimeout(() => {
      setStep(1);
      setMaxStepReached((m) => Math.max(m, 1));
      setError(null);
    }, TYPE_SELECT_ADVANCE_DELAY_MS);
  }

  function selectSeatingMode(seatingMode: SeatingMode) {
    update({ seatingMode });
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    advanceTimer.current = setTimeout(() => {
      setStep(2);
      setMaxStepReached((m) => Math.max(m, 2));
      setError(null);
    }, TYPE_SELECT_ADVANCE_DELAY_MS);
  }

  async function handleSubmit() {
    setError(null);
    for (let i = 0; i < WIZARD_STEP_COUNT; i++) {
      const stepError = validateStep(i, wizard, undefined, ownLayouts);
      if (stepError) {
        setStep(i);
        setMaxStepReached((m) => Math.max(m, i));
        setError(stepError);
        return;
      }
    }
    const contacts = parseCoupleContacts({
      contact_email: wizard.contactEmail,
      contact_phone: wizard.contactPhone,
      contact_email_2: wizard.contactEmail2,
    });
    if (!contacts.ok) {
      setError(contacts.error);
      return;
    }
    setIsSubmitting(true);
    try {
      // A hall already taken at these hours: no "create anyway" (decision
      // 3). Asked once more right before saving; if asking fails, the
      // database still decides.
      if (spaceInput) {
        const conflict = await checkSpaceViaApi(spaceInput).catch(() => null);
        setSpaceConflict(conflict);
        if (conflict) {
          setError(conflict);
          return;
        }
      }
      const organizers = wizardOrganizers(wizard);
      // Organizers and finance travel in the same request and are set
      // server-side, atomically with the event row (security review fix —
      // create_event_credentials is no longer callable directly from the
      // browser; see lib/venue/events.ts's createEvent/CreateEventInput).
      await createEventViaApi(
        {
          venue_id: venueId,
          couple_names: wizard.name,
          event_date: wizard.date,
          start_time: wizard.startTime || null,
          end_time: wizard.endTime || null,
          event_type: wizard.type ?? "other",
          event_type_label: normalizeEventTypeLabel(wizard.type ?? "other", wizard.typeLabel),
          seating_mode: wizard.seatingMode ?? "full",
          status: wizard.status,
          guest_count_estimate: wizard.guestCount,
          room_ids: wizard.roomIds,
          ...(ownLayouts ? { room_layouts: wizard.roomLayouts } : {}),
          menu_template_ids: wizard.menuTemplateIds,
          ...(wizard.customMenu ? { custom_menu: { name: wizard.customMenu.name, item_ids: wizard.customMenu.itemIds } } : {}),
          contacts: contacts.data,
          organizers,
          total_price: wizard.totalPrice === "" ? null : Number(wizard.totalPrice),
          deposit_paid: wizard.depositPaid === "" ? null : Number(wizard.depositPaid),
          // 0182: only while the total is still the calculator's price × guests.
          ...(wizard.perGuest && totalMatchesPerGuest(wizard.totalPrice === "" ? null : Number(wizard.totalPrice), wizard.perGuest.price, wizard.perGuest.guests)
            ? { price_per_guest: wizard.perGuest.price, contracted_guests: wizard.perGuest.guests }
            : {}),
        },
        managerToken,
      );

      // The password is only ever visible here; show it before leaving.
      setCreated(organizers.map((o) => ({ username: o.username, password: o.password })));
    } catch (err) {
      setError(errorMessage(err, "Не успеа креирањето на настанот. Обидете се повторно."));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (created) {
    return (
      <div className="ev-wiz-text">
        <EventWizardSuccess
          typeLabel={wizard.type ? eventTypeLabel({ event_type: wizard.type, event_type_label: wizard.typeLabel }) : ""}
          name={wizard.name}
          date={wizard.date}
          startTime={wizard.startTime}
          who={wizardWho(wizard.type)}
          logins={created}
          onCreateAnother={resetWizard}
          onDone={onCreated}
        />
      </div>
    );
  }

  const titles = wizardStepTitles(wizard.type);
  const [title, subtitle] = titles[step];
  const showPreview = step > 0;

  return (
    <div className={`ev-wiz-layout${showPreview ? "" : " full"} ev-wiz-text`}>
      <div className={`ev-wiz-main${step === 1 ? " has-sprig" : ""}`}>
        {step === 1 ? <SprigIcon className="ev-wiz-sprig" /> : null}
        <div className="ev-wiz-head">
          <h2 className="ev-wiz-title">{title}</h2>
          <div className="ev-wiz-dots" role="group" aria-label="Чекори">
            {titles.map((_, i) => (
              <button
                key={i}
                type="button"
                className={`ev-wiz-dot${i === step ? " cur" : i <= maxStepReached ? " done" : ""}`}
                aria-label={`Чекор ${i + 1}`}
                aria-current={i === step ? "step" : undefined}
                disabled={i > maxStepReached}
                onClick={() => goToStep(i)}
              />
            ))}
            <span className="ev-wiz-count">{step + 1} / {WIZARD_STEP_COUNT}</span>
          </div>
        </div>

        <div className="ev-wiz-fade" key={step}>
          <p className="ev-wiz-sub">{subtitle}</p>

          {step === 0 ? (
            <EventTypeStep
              selected={wizard.type}
              onSelect={selectType}
              customLabel={wizard.typeLabel}
              onCustomLabelChange={(typeLabel) => update({ typeLabel })}
              onContinue={() => goToStep(1)}
            />
          ) : null}
          {step === 1 ? <SeatingModeStep selected={wizard.seatingMode} onSelect={selectSeatingMode} /> : null}
          {step === 2 ? <NameStep type={wizard.type} name={wizard.name} onChange={(name) => update(nameChanged(wizard, name))} /> : null}
          {step === 3 ? (
            <DateTimeStep
              date={wizard.date}
              startTime={wizard.startTime}
              endTime={wizard.endTime}
              rooms={rooms}
              bookedDatesByRoom={bookedDatesByRoom}
              eventCountsByDate={eventCountsByDate}
              allowPast={wizard.allowPast}
              // Turned off again, a past day already picked is dropped.
              onAllowPastChange={(allowPast) => update({ allowPast, ...(!allowPast && wizard.date && wizard.date < todayIn() ? { date: "" } : {}) })}
              onDateChange={(date) => update({ date })}
              onStartChange={(startTime) => update({ startTime })}
              onEndChange={(endTime) => update({ endTime })}
              onCalendarMonthChange={handleCalendarMonthChange}
            />
          ) : null}
          {step === 4 ? <GuestsStep guestCount={wizard.guestCount} onChange={(guestCount) => update({ guestCount })} /> : null}
          {step === 5 ? (
            <RoomsStep
              rooms={rooms}
              selectedRoomIds={wizard.roomIds}
              singleRoom={wizard.seatingMode === "mini"}
              roomLayouts={ownLayouts ? wizard.roomLayouts : null}
              onOpenRoomLayout={setLayoutRoomId}
              onToggleRoom={toggleRoom}
            />
          ) : null}
          {step === 6 ? (
            <MenuStep
              menuTemplates={menuTemplates}
              menuTemplateIds={wizard.menuTemplateIds}
              onToggleMenu={toggleMenu}
              onClearMenus={() => update({ menuTemplateIds: [], customMenu: null })}
              onViewMenu={setViewingMenuIndex}
              customMenu={wizard.customMenu}
              customMenuEnabled={customMenuEnabled}
              customMenuError={customMenuError}
              onOpenCustomMenu={openCustomMenuBuilder}
              onRemoveCustomMenu={() => update({ customMenu: null })}
            />
          ) : null}
          {step === 7 ? (
            <PriceStep
              totalPrice={wizard.totalPrice}
              depositPaid={wizard.depositPaid}
              guestCount={wizard.guestCount}
              onTotalChange={(totalPrice, perGuest) => update(perGuest ? { totalPrice, perGuest } : { totalPrice })}
              onDepositChange={(depositPaid) => update({ depositPaid })}
            />
          ) : null}
          {step === 8 ? (
            <CredentialsStep
              isWedding={wizard.type === "wedding"}
              first={{
                fullName: wizard.orgName,
                email: wizard.orgEmail,
                phone: wizard.orgPhone,
                party: wizard.orgParty,
                username: wizard.username,
                usernameTouched: wizard.usernameTouched,
                password: wizard.password,
              }}
              second={wizard.organizer2}
              onFirstChange={updateFirstOrganizer}
              onSecondChange={updateSecondOrganizer}
              onAddSecond={() => update({ organizer2: emptyOrganizerDraft() })}
              onRemoveSecond={() => update({ organizer2: null })}
            />
          ) : null}
          {step === 9 ? (
            <ContactStep
              email={wizard.contactEmail}
              email2={wizard.contactEmail2}
              phone={wizard.contactPhone}
              status={wizard.status}
              onEmailChange={(contactEmail) => update({ contactEmail })}
              onEmail2Change={(contactEmail2) => update({ contactEmail2 })}
              onPhoneChange={(contactPhone) => update({ contactPhone })}
              onStatusChange={(status: EventStatus) => update({ status })}
            />
          ) : null}
        </div>

        {spaceConflict && step >= 3 && error !== spaceConflict ? (
          <p className="ev-wiz-err" role="alert" data-testid="space-conflict">
            {spaceConflict}
          </p>
        ) : null}
        <p className="ev-wiz-err" role={error ? "alert" : undefined}>
          {error}
        </p>

        {step === 1 && wizard.seatingMode ? (
          // Back on this step with a choice already made: carry on without re-picking.
          <div className="ev-wiz-mode-next">
            <button type="button" className="btn btn-gold" onClick={() => goToStep(2)}>
              Продолжи <Icon name="right" size="sm" />
            </button>
          </div>
        ) : step === 0 || step === 1 ? (
          <p style={{ margin: "14px 0 0", fontSize: "var(--fs-sm)", color: "var(--muted)", textAlign: "center" }}>
            {step === 0 ? "Кликнете на типот за да продолжите" : "Кликнете на начинот на седење за да продолжите"}
          </p>
        ) : (
          <div className="ev-wiz-foot">
            <button type="button" className="btn btn-ghost" onClick={() => goToStep(Math.max(0, step - 1))}>
              <Icon name="left" size="sm" /> Назад
            </button>
            <div className="ev-wiz-foot-right">
              {step === 7 ? (
                <button type="button" className="btn btn-ghost" onClick={() => goToStep(step + 1)}>
                  Прескокни
                </button>
              ) : null}
              {step < WIZARD_STEP_COUNT - 1 ? (
                <button type="button" className="btn btn-gold" onClick={() => goToStep(step + 1)}>
                  Понатаму <Icon name="right" size="sm" />
                </button>
              ) : (
                <button type="button" className="btn btn-gold" disabled={isSubmitting} onClick={handleSubmit}>
                  <Icon name="sparkles" size="sm" /> {isSubmitting ? "Се креира..." : "Креирај настан"}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {showPreview ? <EventWizardPreview state={wizard} rooms={rooms} menuTemplates={menuTemplates} maxStepReached={maxStepReached} /> : null}

      {customMenuDishes ? (
        <Modal title="Сопствено мени" onClose={() => setCustomMenuDishes(null)} wide hideHeader>
          <PackageBuilder
            venueId={venueId}
            template={{ id: "", venue_id: venueId, name: wizard.customMenu?.name ?? "Сопствено мени", description: null }}
            initialItemIds={wizard.customMenu?.itemIds ?? []}
            items={customMenuDishes}
            allowDelete={false}
            // Kept in the form only: it is created together with the event.
            onSave={async ({ name, itemIds }) => {
              if (itemIds.length === 0) throw new Error("Изберете барем едно јадење.");
              update({ customMenu: { name, itemIds } });
            }}
            onClose={() => setCustomMenuDishes(null)}
            onChanged={() => undefined}
          />
        </Modal>
      ) : null}

      {layoutRoomId ? (
        (() => {
          const room = rooms.find((r) => r.id === layoutRoomId);
          if (!room) return null;
          return (
            <EventRoomLayoutModal
              roomId={room.id}
              roomName={room.name}
              widthCm={room.width_cm}
              heightCm={room.height_cm}
              initialElements={wizard.roomLayouts[room.id]}
              onResolved={(elements) => handleRoomLayoutResolved(room.id, elements)}
              onClose={() => setLayoutRoomId(null)}
            />
          );
        })()
      ) : null}

      {viewingMenuIndex !== null ? (
        <MenuFlipModal
          templates={menuTemplates}
          openIndex={viewingMenuIndex}
          selectedIds={wizard.menuTemplateIds}
          onNavigate={setViewingMenuIndex}
          onPick={toggleMenu}
          onClose={() => setViewingMenuIndex(null)}
        />
      ) : null}
    </div>
  );
}
