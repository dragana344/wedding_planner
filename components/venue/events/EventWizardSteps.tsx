"use client";

import { Icon } from "@/components/venue/shell/Icon";
import { EVENT_TYPE_LABEL_MAX, TYPE_META } from "@/lib/venue/event-display";
import { countOf } from "@/lib/plural";
import { STATUS_OPTIONS } from "@/lib/venue/event-display";
import { formatDen } from "@/lib/money";
import { formatPrice } from "@/lib/venue/menu-display";
import type { EventType, EventStatus } from "@/lib/venue/events";
import type { SeatingMode, OrganizerParty } from "@/lib/venue/event-wizard";
import { generateRandomPassword } from "@/lib/venue/credentials";
import type { Room } from "@/lib/venue/rooms";
import type { MenuTemplate, MenuItem } from "@/lib/venue/menus";
import { LockedBanner } from "@/components/entitlements/LockedBanner";
import { EventDatePicker } from "./EventDatePicker";
import { EventTypeIllustration, SeatingModeIllustration } from "./EventTypeIllustration";
import { PriceCalculator } from "./PriceCalculator";
import { formatMkDateWithWeekday, todayIn } from "@/lib/date";
import { TimeInput } from "@/components/shared/TimeInput";
import { MIN_PASSWORD_LENGTH } from "@/lib/security/password";

const SEATING_MODE_META: Record<SeatingMode, { label: string; description: string }> = {
  full: { label: "Цел простор", description: "Настанот го зафаќа целиот простор (свадба, голема прослава)." },
  mini: { label: "Мини настан", description: "Настанот зафаќа само дел од капацитетот - просторот работи нормално покрај него." },
};

export type MenuTemplateWithItems = MenuTemplate & { items: MenuItem[] };

const NAME_PLACEHOLDERS: Record<EventType, string> = {
  wedding: "пр. Ивана & Марко",
  birthday: "пр. Првиот роденден на Ива",
  graduation: "пр. Матурска вечер 2027",
  baptism: "пр. Крштевање на Лука",
  anniversary: "пр. 25 години заедно",
  family: "пр. Семеен ручек",
  corporate: "пр. Годишна вечера на фирмата",
  conference: "пр. Конференција за технологија",
  presentation: "пр. Промоција на производ",
  seminar: "пр. Обука за продажба",
  team_building: "пр. Тим-билдинг на фирмата",
  new_year: "пр. Дочек 2027",
  school: "пр. Крај на учебната година",
  baby_shower: "пр. Бебешка забава за Ана",
  other: "пр. Име на прославата",
};

export function EventTypeStep({
  selected,
  onSelect,
  customLabel,
  onCustomLabelChange,
  onContinue,
}: {
  selected: EventType | null;
  onSelect: (type: EventType) => void;
  /** "Друго": the venue's own name for the event type. */
  customLabel: string;
  onCustomLabelChange: (value: string) => void;
  onContinue: () => void;
}) {
  return (
    <>
      <div className="ev-wiz-types">
        {(Object.entries(TYPE_META) as [EventType, (typeof TYPE_META)[EventType]][]).map(([key, meta]) => (
          <button
            key={key}
            type="button"
            className={`ev-wiz-ty${selected === key ? " on" : ""}`}
            aria-pressed={selected === key}
            onClick={() => onSelect(key)}
          >
            <span className="ev-wiz-ty-art">
              <EventTypeIllustration type={key} />
            </span>
            {meta.label}
          </button>
        ))}
      </div>
      {selected === "other" ? (
        <form
          className="ev-wiz-other"
          onSubmit={(e) => {
            e.preventDefault();
            onContinue();
          }}
        >
          <label className="lab-s" htmlFor="wizard-type-label">
            Каков настан?
          </label>
          <div className="ev-wiz-other-row">
            <input
              id="wizard-type-label"
              className="fld"
              value={customLabel}
              onChange={(e) => onCustomLabelChange(e.target.value)}
              placeholder="пр. Прослава за 20 години брак"
              maxLength={EVENT_TYPE_LABEL_MAX}
              autoFocus
            />
            <button type="submit" className="btn btn-gold">
              Продолжи <Icon name="right" size="sm" />
            </button>
          </div>
          <p className="ev-hint">Ова име ќе стои наместо „Друго“ насекаде каде што се прикажува настанот.</p>
        </form>
      ) : null}
    </>
  );
}

export function SeatingModeStep({ selected, onSelect }: { selected: SeatingMode | null; onSelect: (mode: SeatingMode) => void }) {
  return (
    <div className="ev-wiz-modes">
      {(Object.entries(SEATING_MODE_META) as [SeatingMode, (typeof SEATING_MODE_META)[SeatingMode]][]).map(([key, meta]) => (
        <button
          key={key}
          type="button"
          className={`ev-wiz-mode${selected === key ? " on" : ""}`}
          aria-pressed={selected === key}
          onClick={() => onSelect(key)}
        >
          {selected === key ? (
            <span className="ev-wiz-mode-check" aria-hidden>
              <Icon name="tick" size="sm" />
            </span>
          ) : null}
          <span className="ev-wiz-mode-art">
            <SeatingModeIllustration mode={key} />
          </span>
          <span className="ev-wiz-mode-title">{meta.label}</span>
          <span className="ev-wiz-mode-desc">{meta.description}</span>
        </button>
      ))}
    </div>
  );
}

export function NameStep({
  type,
  name,
  onChange,
}: {
  type: EventType | null;
  name: string;
  onChange: (value: string) => void;
}) {
  const isWedding = type === "wedding";
  return (
    <div>
      <label className="lab-s" htmlFor="ev-wiz-name">
        {isWedding ? "Имиња на младенците" : "Име на прославата"} <span className="req">*</span>
      </label>
      <input
        id="ev-wiz-name"
        className="ev-wiz-big"
        value={name}
        onChange={(e) => onChange(e.target.value)}
        placeholder={type ? NAME_PLACEHOLDERS[type] : ""}
        autoComplete="off"
      />
    </div>
  );
}

export function DateTimeStep({
  date,
  startTime,
  endTime,
  rooms,
  bookedDatesByRoom,
  eventCountsByDate,
  allowPast = false,
  onAllowPastChange,
  onDateChange,
  onStartChange,
  onEndChange,
  onCalendarMonthChange,
}: {
  date: string;
  startTime: string;
  endTime: string;
  /** The venue's rooms — rooms aren't picked yet at this step, so the calendar rings every room's bookings, not just a chosen one's. */
  rooms?: Room[];
  /** roomId -> booked dates, in the calendar's currently visible month, where that room has a full-capacity event. */
  bookedDatesByRoom?: Record<string, string[]>;
  /** date -> how many events the venue already has that day, in the visible month. */
  eventCountsByDate?: Record<string, number>;
  /** "Внеси минат настан": past days stay closed until it is ticked. */
  allowPast?: boolean;
  onAllowPastChange?: (value: boolean) => void;
  onDateChange: (value: string) => void;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  /** Fires when the calendar's visible month changes, so the parent can fetch that month's booked dates. */
  onCalendarMonthChange?: (year: number, month: number) => void;
}) {
  // A plain string comparison is enough here: both are "HH:MM", and an end
  // time that sorts at or before the start time only happens when the
  // event runs past midnight into the next day.
  const endsNextDay = Boolean(startTime && endTime && endTime <= startTime);
  // formatMkDateWithWeekday's weekday is lowercase (matches its other use in
  // EventWizardPreview's running list) — capitalized here only, to read as
  // its own heading rather than mid-sentence.
  const dateSummary = date ? formatMkDateWithWeekday(date) : "Изберете датум подолу";
  return (
    <div className="ev-dt">
      <div className="ev-dt-summary">
        <Icon name="cal" />
        <div>
          <p className="lab-s">Датум</p>
          <p className="ev-dt-summary-val">{dateSummary.charAt(0).toUpperCase() + dateSummary.slice(1)}</p>
        </div>
      </div>
      <div className="ev-dt-cols">
        <div className="ev-dt-cal-col">
          <EventDatePicker
            value={date}
            onChange={onDateChange}
            rooms={rooms ?? []}
            bookedDatesByRoom={bookedDatesByRoom ?? {}}
            eventCountsByDate={eventCountsByDate ?? {}}
            minDate={allowPast ? undefined : todayIn()}
            onMonthChange={onCalendarMonthChange ?? (() => {})}
          />
          {onAllowPastChange ? (
            <label className="ev-dt-past">
              <input type="checkbox" checked={allowPast} onChange={(e) => onAllowPastChange(e.target.checked)} />
              Внеси минат настан
            </label>
          ) : null}
        </div>
        <div className="ev-dt-time-col">
          <div className="ev-field">
            <label className="lab-s" htmlFor="ev-wiz-start">
              <Icon name="clock" size="sm" /> Почеток <span className="req">*</span>
            </label>
            <TimeInput id="ev-wiz-start" className="fld" value={startTime} onChange={onStartChange} />
          </div>
          <div className="ev-field">
            <label className="lab-s" htmlFor="ev-wiz-end">
              <Icon name="clock" size="sm" /> Крај <span className="req">*</span>
            </label>
            <TimeInput id="ev-wiz-end" className="fld" value={endTime} onChange={onEndChange} />
          </div>
          {endsNextDay ? (
            <p className="ev-dt-hint">
              <Icon name="help" size="sm" /> Завршува следниот ден
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const GUEST_CHIPS = [50, 100, 150, 200, 300, 400];

export function GuestsStep({ guestCount, onChange }: { guestCount: number; onChange: (count: number) => void }) {
  return (
    <div>
      <div style={{ textAlign: "center", padding: "4px 0 10px" }}>
        <span className="ev-wiz-guest-num">~{guestCount}</span>
        <span style={{ fontSize: "var(--fs-md)", color: "var(--muted)", marginLeft: 8 }}>гости</span>
      </div>
      <input
        type="range"
        className="ev-wiz-range"
        min={10}
        max={600}
        step={10}
        value={guestCount}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label="Број на гости"
      />
      <div className="ev-wiz-chips">
        {GUEST_CHIPS.map((g) => (
          <button key={g} type="button" className={`ev-wiz-chip${guestCount === g ? " on" : ""}`} onClick={() => onChange(g)}>
            {g}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RoomsStep({
  rooms,
  selectedRoomIds,
  onToggleRoom,
  singleRoom,
  seatingMode,
  roomLayouts,
  onOpenRoomLayout,
}: {
  rooms: Room[];
  selectedRoomIds: string[];
  onToggleRoom: (roomId: string) => void;
  /** Project B §2: a mini-event claims exactly one room — picking another swaps the choice instead of adding to it. */
  singleRoom?: boolean;
  /** 'mini' events never get this section at all — they have no seating concept (Project B §3). */
  seatingMode?: SeatingMode | null;
  /** Which selected rooms already have a resolved starting layout. */
  roomLayouts?: Record<string, unknown[]>;
  onOpenRoomLayout?: (roomId: string) => void;
}) {
  return (
    <div>
      <p className="lab-s" style={{ marginBottom: 10 }}>
        Простории
      </p>
      {singleRoom ? (
        <p className="ev-hint" style={{ marginBottom: 10 }}>
          Мини настанот дели простор со други резервации - изберете само една сала.
        </p>
      ) : null}
      {rooms.length === 0 ? (
        <p className="ev-hint" style={{ marginBottom: 20 }}>
          Нема дефинирани простории за овој локал.
        </p>
      ) : (
        <div className="ev-wiz-opts cols-2" style={{ marginBottom: 20 }}>
          {rooms.map((room) => {
            const on = selectedRoomIds.includes(room.id);
            return (
              <button key={room.id} type="button" className={`ev-wiz-opt${on ? " on" : ""}`} aria-pressed={on} onClick={() => onToggleRoom(room.id)}>
                <span className="ev-wiz-opt-ic">
                  <Icon name="building" size="sm" />
                </span>
                {room.name}
                <span className="ev-wiz-tick">{on ? <Icon name="tick" size="sm" /> : null}</span>
              </button>
            );
          })}
        </div>
      )}
      {seatingMode === "full" && selectedRoomIds.length > 0 ? (
        <div>
          <p className="lab-s" style={{ marginBottom: 10 }}>
            Распоред на маси
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {selectedRoomIds.map((roomId) => {
              const room = rooms.find((r) => r.id === roomId);
              const resolved = Boolean(roomLayouts?.[roomId]);
              return (
                <div key={roomId} className={`ev-wiz-opt-row${resolved ? " on" : ""}`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px" }}>
                  <span>
                    {room?.name ?? roomId}
                    <span className="ev-wiz-opt-sub" style={{ display: "block" }}>
                      {resolved ? "Распоредот е избран" : "Треба да изберете распоред"}
                    </span>
                  </span>
                  <button type="button" className="btn btn-ghost" onClick={() => onOpenRoomLayout?.(roomId)}>
                    {resolved ? "Промени" : "Избери распоред"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function MenuStep({
  menuTemplates,
  menuTemplateIds,
  onToggleMenu,
  onClearMenus,
  onViewMenu,
  customMenu,
  customMenuEnabled,
  customMenuError,
  onOpenCustomMenu,
  onRemoveCustomMenu,
}: {
  menuTemplates: MenuTemplateWithItems[];
  /** Several menus can be picked at once (e.g. classic + посно for mixed diets). */
  menuTemplateIds: string[];
  onToggleMenu: (menuTemplateId: string) => void;
  onClearMenus: () => void;
  onViewMenu: (index: number) => void;
  /** The event's own menu, built here; saved together with the event. */
  customMenu: { name: string; itemIds: string[] } | null;
  /** Whether the plan includes the custom menu; null while unknown. */
  customMenuEnabled: boolean | null;
  customMenuError: string | null;
  onOpenCustomMenu: () => void;
  onRemoveCustomMenu: () => void;
}) {
  const noMenu = menuTemplateIds.length === 0 && !customMenu;
  return (
    <div>
      <p className="ev-hint" style={{ marginBottom: 10 }}>
        Можете да изберете повеќе менија - на пример класично и посно, за гости со различна исхрана.
      </p>
      <div className="ev-wiz-opts">
        <button
          type="button"
          className={`ev-wiz-opt${noMenu ? " on" : ""}`}
          aria-pressed={noMenu}
          onClick={onClearMenus}
        >
          <span className="ev-wiz-opt-ic">
            <Icon name="ban" size="sm" />
          </span>
          Без мени
          <span className="ev-wiz-tick">{noMenu ? <Icon name="tick" size="sm" /> : null}</span>
        </button>
        {menuTemplates.map((template, index) => {
          const on = menuTemplateIds.includes(template.id);
          const vegCount = template.items.filter((i) => i.is_vegetarian).length;
          const total = template.items.reduce((sum, i) => sum + (i.price ?? 0), 0);
          return (
            <div key={template.id} className={`ev-wiz-opt ev-wiz-opt-row${on ? " on" : ""}`}>
              <button
                type="button"
                className="ev-wiz-opt-main"
                aria-pressed={on}
                aria-label={template.name}
                onClick={() => onToggleMenu(template.id)}
              >
                <span className="ev-wiz-opt-ic">
                  <Icon name="cutlery" size="sm" />
                </span>
                <span style={{ minWidth: 0 }}>
                  <span>{template.name}</span>
                  <span className="ev-wiz-opt-sub">
                    {countOf(template.items.length, "јадење", "јадења")} · {vegCount} вегетаријански · ≈ {formatPrice(total)} по гостин
                  </span>
                </span>
              </button>
              <button type="button" className="ev-wiz-opt-view" aria-label={`Погледни што содржи ${template.name}`} onClick={() => onViewMenu(index)}>
                <Icon name="eye" size="sm" /> Погледни
              </button>
              <button
                type="button"
                className="ev-wiz-tick"
                aria-pressed={on}
                aria-label={on ? `Отстрани го ${template.name}` : `Избери го ${template.name}`}
                onClick={() => onToggleMenu(template.id)}
              >
                {on ? <Icon name="tick" size="sm" /> : null}
              </button>
            </div>
          );
        })}
        {customMenu ? (
          <div className="ev-wiz-opt ev-wiz-opt-row on">
            <button type="button" className="ev-wiz-opt-main" aria-label={`Уреди го ${customMenu.name}`} onClick={onOpenCustomMenu}>
              <span className="ev-wiz-opt-ic">
                <Icon name="cutlery" size="sm" />
              </span>
              <span style={{ minWidth: 0 }}>
                <span>{customMenu.name}</span>
                <span className="ev-wiz-opt-sub">Сопствено мени · {countOf(customMenu.itemIds.length, "јадење", "јадења")}</span>
              </span>
            </button>
            <button type="button" className="ev-wiz-opt-view" onClick={onOpenCustomMenu}>
              <Icon name="edit" size="sm" /> Уреди
            </button>
            <button type="button" className="ev-wiz-tick" aria-label={`Отстрани го ${customMenu.name}`} onClick={onRemoveCustomMenu}>
              <Icon name="tick" size="sm" />
            </button>
          </div>
        ) : customMenuEnabled !== false ? (
          <button type="button" className="ev-wiz-opt" onClick={onOpenCustomMenu}>
            <span className="ev-wiz-opt-ic">
              <Icon name="plus" size="sm" />
            </span>
            <span style={{ minWidth: 0 }}>
              <span>Сопствено мени</span>
              <span className="ev-wiz-opt-sub">Мени само за овој настан, составено со парот</span>
            </span>
          </button>
        ) : null}
      </div>
      {customMenuEnabled === false && !customMenu ? (
        <div style={{ marginTop: 10 }}>
          <LockedBanner audience="venue" />
        </div>
      ) : null}
      {customMenuError ? (
        <p role="alert" className="ev-wiz-err" style={{ marginTop: 8 }}>
          {customMenuError}
        </p>
      ) : null}
    </div>
  );
}

export function PriceStep({
  totalPrice,
  depositPaid,
  guestCount,
  onTotalChange,
  onDepositChange,
}: {
  totalPrice: string;
  depositPaid: string;
  guestCount: number;
  /** `perGuest` (0182) when the total came from the per-guest calculator. */
  onTotalChange: (value: string, perGuest?: { price: number; guests: number }) => void;
  onDepositChange: (value: string) => void;
}) {
  const total = Number(totalPrice) || 0;
  const deposit = Number(depositPaid) || 0;
  const pct = total ? Math.min(100, (deposit / total) * 100) : 0;
  return (
    <div>
      <div className="ev-form-grid">
        <div className="ev-field">
          <label className="lab-s" htmlFor="ev-wiz-total">
            Вкупна цена
          </label>
          <div className="ev-wiz-cur">
            <input id="ev-wiz-total" className="fld" type="number" min={0} step="0.01" value={totalPrice} onChange={(e) => onTotalChange(e.target.value)} placeholder="0" />
            <span>МКД</span>
          </div>
          <div style={{ marginTop: 6 }}>
            <PriceCalculator guestCount={guestCount} onApply={(value, perGuest) => onTotalChange(String(value), perGuest)} />
          </div>
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="ev-wiz-deposit">
            Платен капар
          </label>
          <div className="ev-wiz-cur">
            <input id="ev-wiz-deposit" className="fld" type="number" min={0} step="0.01" value={depositPaid} onChange={(e) => onDepositChange(e.target.value)} placeholder="0" />
            <span>МКД</span>
          </div>
        </div>
      </div>
      <div style={{ marginTop: 16 }}>
        {total ? (
          <>
            <div className="ev-wiz-rem-row">
              <span>Платено {Math.round(pct)}%</span>
              <span>
                Преостанато <b style={{ fontWeight: 500, color: "var(--ink)" }}>{formatDen(Math.max(0, total - deposit))}</b>
              </span>
            </div>
            <div className="ev-wiz-rem-track">
              <div className="ev-wiz-rem-fill" style={{ width: `${pct}%` }} />
            </div>
          </>
        ) : (
          <p style={{ margin: 0, fontSize: "var(--fs-sm)", color: "var(--muted)" }}>Внесете цена за да видите колку е платено.</p>
        )}
      </div>
    </div>
  );
}

/** One organizer's fields in the "Организатор" step (the same shape for the first and the optional second). */
export interface OrganizerFieldsValue {
  fullName: string;
  email: string;
  phone: string;
  party: OrganizerParty;
  username: string;
  usernameTouched: boolean;
  password: string;
}

function OrganizerFields({
  prefix,
  value,
  showParty,
  takenParty,
  onChange,
}: {
  /** Element-id prefix; the first organizer keeps the original "ev-wiz-username"/"ev-wiz-password" ids. */
  prefix: string;
  value: OrganizerFieldsValue;
  showParty: boolean;
  /** The role the other organizer already has, hidden here. */
  takenParty: OrganizerParty;
  onChange: (patch: Partial<OrganizerFieldsValue>) => void;
}) {
  const passwordLength = value.password.length;
  return (
    <div>
      <label className="lab-s" htmlFor={`${prefix}-name`}>
        Име и презиме <span className="req">*</span>
      </label>
      <input
        id={`${prefix}-name`}
        className="fld"
        value={value.fullName}
        onChange={(e) => onChange({ fullName: e.target.value })}
        autoComplete="off"
      />
      <label className="lab-s" htmlFor={`${prefix}-email`} style={{ marginTop: 14, display: "block" }}>
        Е-пошта <span className="req">*</span>
      </label>
      <input
        id={`${prefix}-email`}
        className="fld"
        type="email"
        value={value.email}
        onChange={(e) => onChange({ email: e.target.value })}
        autoComplete="off"
      />
      <label className="lab-s" htmlFor={`${prefix}-phone`} style={{ marginTop: 14, display: "block" }}>
        Телефон (по желба)
      </label>
      <input
        id={`${prefix}-phone`}
        className="fld"
        type="tel"
        value={value.phone}
        onChange={(e) => onChange({ phone: e.target.value })}
        autoComplete="off"
      />
      {showParty ? (
        <>
          <label className="lab-s" htmlFor={`${prefix}-party`} style={{ marginTop: 14, display: "block" }}>
            Улога
          </label>
          <select id={`${prefix}-party`} className="fld" value={value.party} onChange={(e) => onChange({ party: e.target.value as OrganizerParty })}>
            <option value="">Без ознака</option>
            {takenParty !== "bride" ? <option value="bride">Невеста</option> : null}
            {takenParty !== "groom" ? <option value="groom">Младоженец</option> : null}
          </select>
        </>
      ) : null}
      <label className="lab-s" htmlFor={`${prefix}-username`} style={{ marginTop: 14, display: "block" }}>
        Корисничко име <span className="req">*</span>
      </label>
      <input
        id={`${prefix}-username`}
        className="fld"
        style={{ fontVariantNumeric: "tabular-nums" }}
        value={value.username}
        onChange={(e) => onChange({ username: e.target.value, usernameTouched: true })}
        placeholder="пр. ivana-marko"
        autoComplete="off"
      />
      <p style={{ fontSize: "var(--fs-sm)", color: "var(--muted)", margin: "5px 0 16px" }}>
        {!value.usernameTouched && value.username ? "Предлог од името, може да се смени" : " "}
      </p>
      <label className="lab-s" htmlFor={`${prefix}-password`}>
        Лозинка <span className="req">*</span>
      </label>
      <div style={{ display: "flex", gap: 10 }}>
        <input
          id={`${prefix}-password`}
          className="fld"
          style={{ fontVariantNumeric: "tabular-nums" }}
          value={value.password}
          onChange={(e) => onChange({ password: e.target.value })}
          autoComplete="off"
        />
        <button type="button" className="btn btn-ghost" onClick={() => onChange({ password: generateRandomPassword() })}>
          <Icon name="wand" size="sm" /> Генерирај
        </button>
      </div>
      <p style={{ fontSize: "var(--fs-sm)", color: "var(--muted)", margin: "6px 0 0" }}>
        {passwordLength >= MIN_PASSWORD_LENGTH ? (
          <span style={{ color: "var(--gold-text)" }}>
            <Icon name="check" size="sm" /> Доволно долга
          </span>
        ) : (
          `Најмалку ${MIN_PASSWORD_LENGTH} знаци${passwordLength ? ` (уште ${MIN_PASSWORD_LENGTH - passwordLength})` : ""}`
        )}
      </p>
    </div>
  );
}

/** Step "Организатор": the required first organizer and an optional second one (for a wedding: the bride and the groom). */
export function CredentialsStep({
  isWedding,
  first,
  second,
  onFirstChange,
  onSecondChange,
  onAddSecond,
  onRemoveSecond,
}: {
  isWedding: boolean;
  first: OrganizerFieldsValue;
  second: OrganizerFieldsValue | null;
  onFirstChange: (patch: Partial<OrganizerFieldsValue>) => void;
  onSecondChange: (patch: Partial<OrganizerFieldsValue>) => void;
  onAddSecond: () => void;
  onRemoveSecond: () => void;
}) {
  return (
    <div>
      <OrganizerFields prefix="ev-wiz" value={first} showParty={isWedding} takenParty={second?.party ?? ""} onChange={onFirstChange} />
      {second ? (
        <fieldset style={{ border: 0, borderTop: "1px solid var(--line, #e7dfcf)", margin: "22px 0 0", padding: "16px 0 0" }}>
          <legend className="lab-s" style={{ padding: "0 8px 0 0" }}>
            Втор организатор
          </legend>
          <OrganizerFields prefix="ev-wiz-o2" value={second} showParty={isWedding} takenParty={first.party} onChange={onSecondChange} />
          <button type="button" className="btn btn-ghost" style={{ paddingLeft: 0, marginTop: 8 }} onClick={onRemoveSecond}>
            Отстрани го вториот организатор
          </button>
        </fieldset>
      ) : (
        <button type="button" className="btn btn-ghost" style={{ paddingLeft: 0, marginTop: 18, color: "var(--gold-text)" }} onClick={onAddSecond}>
          <Icon name="plus" size="sm" /> Додади втор организатор (по желба)
        </button>
      )}
    </div>
  );
}

export function ContactStep({
  email,
  email2,
  phone,
  status,
  onEmailChange,
  onEmail2Change,
  onPhoneChange,
  onStatusChange,
}: {
  email: string;
  email2: string;
  phone: string;
  status: EventStatus;
  onEmailChange: (value: string) => void;
  onEmail2Change: (value: string) => void;
  onPhoneChange: (value: string) => void;
  onStatusChange: (value: EventStatus) => void;
}) {
  return (
    <div className="ev-form-grid">
      <div className="ev-field ev-field-wide">
        <label className="lab-s" htmlFor="ev-wiz-email">
          Е-пошта <span className="req">*</span>
        </label>
        <input id="ev-wiz-email" className="fld" type="email" required value={email} onChange={(e) => onEmailChange(e.target.value)} />
      </div>
      <div className="ev-field ev-field-wide">
        <label className="lab-s" htmlFor="ev-wiz-email2">
          Втора е-пошта (по желба)
        </label>
        <input id="ev-wiz-email2" className="fld" type="email" value={email2} onChange={(e) => onEmail2Change(e.target.value)} />
      </div>
      <div className="ev-field ev-field-wide">
        <label className="lab-s" htmlFor="ev-wiz-phone">
          Телефон <span className="req">*</span>
        </label>
        <input id="ev-wiz-phone" className="fld" type="tel" required value={phone} onChange={(e) => onPhoneChange(e.target.value)} />
      </div>
      <div className="ev-field ev-field-wide">
        <label className="lab-s" htmlFor="ev-wiz-status">
          Статус на настанот
        </label>
        <select id="ev-wiz-status" className="fld" value={status} onChange={(e) => onStatusChange(e.target.value as EventStatus)}>
          {STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
