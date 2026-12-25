import type { EventType, EventStatus } from "./events";
import { depositExceedsTotal, DEPOSIT_OVER_TOTAL_ERROR } from "./event-finance";
import { parseCoupleContacts } from "./event-contacts";
import { EVENT_END_REQUIRED_ERROR, EVENT_START_REQUIRED_ERROR } from "./event-end";
import { transliterateToSlug } from "./transliterate";
import type { SnapshotElement } from "./room-presets";
import { todayIn } from "@/lib/date";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@/lib/security/password";

export const WIZARD_STEP_COUNT = 10;

export type SeatingMode = "full" | "mini";

export type OrganizerParty = "" | "bride" | "groom";

/** The second (optional) organizer's fields; the first organizer's live on WizardState itself. */
export interface OrganizerDraft {
  fullName: string;
  email: string;
  phone: string;
  party: OrganizerParty;
  username: string;
  usernameTouched: boolean;
  password: string;
}

export function emptyOrganizerDraft(): OrganizerDraft {
  return { fullName: "", email: "", phone: "", party: "", username: "", usernameTouched: false, password: "" };
}

export interface WizardState {
  type: EventType | null;
  /** The venue's own name for a "Друго" event, e.g. "Прослава за 20 години брак" (optional). */
  typeLabel: string;
  /** Project A §1: chosen explicitly, before anything else about the event. */
  seatingMode: SeatingMode | null;
  name: string;
  date: string;
  /** "Внеси минат настан": past days can be picked only with this on. */
  allowPast: boolean;
  startTime: string;
  endTime: string;
  guestCount: number;
  roomIds: string[];
  /** Project A/event-wizard: each selected full-capacity room's resolved
   * starting layout (a saved preset's elements, or ones built from scratch
   * in the wizard), keyed by room_id. A room without an entry here isn't
   * resolved yet — validateStep's room step blocks on that. Unused in mini mode. */
  roomLayouts: Record<string, SnapshotElement[]>;
  menuTemplateIds: string[];
  /** The event's own menu, built here and created together with the event. */
  customMenu: { name: string; itemIds: string[] } | null;
  totalPrice: string;
  /** 0182: set by the per-guest calculator; dropped on save when the total no longer matches it. */
  perGuest?: { price: number; guests: number } | null;
  depositPaid: string;
  /** 0217: the first organizer's contact details (the login fields below are theirs too). */
  orgName: string;
  orgEmail: string;
  orgPhone: string;
  /** Weddings: which of the two organizers this is (a label). */
  orgParty: OrganizerParty;
  /** The optional second organizer; null while the venue has not added one. */
  organizer2: OrganizerDraft | null;
  username: string;
  /** Once the venue edits the username by hand, typing in the name field stops overwriting it. */
  usernameTouched: boolean;
  password: string;
  contactEmail: string;
  contactEmail2: string;
  contactPhone: string;
  status: EventStatus;
}

export function initialWizardState(presetRoomIds: string[] = []): WizardState {
  return {
    type: null,
    typeLabel: "",
    seatingMode: null,
    name: "",
    date: "",
    allowPast: false,
    startTime: "",
    endTime: "",
    guestCount: 120,
    roomIds: presetRoomIds,
    roomLayouts: {},
    menuTemplateIds: [],
    customMenu: null,
    totalPrice: "",
    depositPaid: "",
    orgName: "",
    orgEmail: "",
    orgPhone: "",
    orgParty: "",
    organizer2: null,
    username: "",
    usernameTouched: false,
    password: "",
    contactEmail: "",
    contactEmail2: "",
    contactPhone: "",
    status: "preparation",
  };
}

/** The name field drives the username suggestion until the venue types into the username field itself. */
export function nameChanged(state: WizardState, name: string): Pick<WizardState, "name" | "username"> {
  return { name, username: state.usernameTouched ? state.username : transliterateToSlug(name) };
}

export const PAST_DATE_ERROR = "Датумот е во минатото. Изберете иден датум или вклучете „Внеси минат настан“.";

/**
 * The contact step starts from the first organizer's e-mail and phone (and
 * the second one's e-mail), so they are not typed twice. Only fields still
 * empty, or still holding what was copied before (`previous`), are filled.
 */
export function contactFromOrganizers(
  state: WizardState,
  previous: { email: string; email2: string; phone: string } | null,
): { email: string; email2: string; phone: string } {
  const pick = (current: string, copied: string | undefined, next: string) => (current.trim() === "" || current === copied ? next : current);
  return {
    email: pick(state.contactEmail, previous?.email, state.orgEmail.trim()),
    email2: pick(state.contactEmail2, previous?.email2, state.organizer2?.email.trim() ?? ""),
    phone: pick(state.contactPhone, previous?.phone, state.orgPhone.trim()),
  };
}

const ORGANIZER_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The first problem with one organizer's required fields (name, e-mail, username, password), or null. */
function organizerStepError(o: { fullName: string; email: string; username: string; password: string }): string | null {
  if (!o.fullName.trim()) return "Внесете име и презиме.";
  if (!o.email.trim()) return "Внесете е-пошта.";
  if (!ORGANIZER_EMAIL.test(o.email.trim())) return "Внесете валидна е-пошта.";
  if (!o.username.trim()) return "Внесете корисничко име";
  if (o.password.length < MIN_PASSWORD_LENGTH) return PASSWORD_LENGTH_ERROR;
  return null;
}

/** The organizers the create request carries: the first, plus the second when added. */
export function wizardOrganizers(state: WizardState): {
  full_name: string;
  email: string;
  phone?: string;
  party?: "bride" | "groom";
  username: string;
  password: string;
}[] {
  const forWedding = state.type === "wedding";
  const one = (o: { fullName: string; email: string; phone: string; party: OrganizerParty; username: string; password: string }) => ({
    full_name: o.fullName.trim(),
    email: o.email.trim(),
    ...(o.phone.trim() ? { phone: o.phone.trim() } : {}),
    ...(forWedding && o.party ? { party: o.party } : {}),
    username: o.username.trim(),
    password: o.password,
  });
  const first = one({ fullName: state.orgName, email: state.orgEmail, phone: state.orgPhone, party: state.orgParty, username: state.username, password: state.password });
  return state.organizer2 ? [first, one(state.organizer2)] : [first];
}

/**
 * The error to show under a given step, or null when it's satisfied — the
 * same required fields the previous single-page form enforced (type, name,
 * date, deposit ≤ total, username + a ≥10-char password, a working email and
 * phone for the couple), just surfaced one step at a time instead of all at
 * once. `ownLayouts` is false where the package has no seating, so no hall
 * needs a table plan.
 */
export function validateStep(step: number, state: WizardState, today: string = todayIn(), ownLayouts: boolean = true): string | null {
  switch (step) {
    case 0:
      return state.type ? null : "Изберете тип на настан";
    case 1:
      return state.seatingMode ? null : "Изберете начин на седење";
    case 2:
      if (state.name.trim()) return null;
      return state.type === "wedding" ? "Внесете ги имињата на младенците" : "Внесете име на прославата";
    case 3:
      if (!state.date) return "Изберете датум";
      if (state.date < today && !state.allowPast) return PAST_DATE_ERROR;
      // 0191: every event has a start and an end, so its hall is taken for
      // exactly those hours (an end at or before the start is the next day's).
      if (!state.startTime) return EVENT_START_REQUIRED_ERROR;
      if (!state.endTime) return EVENT_END_REQUIRED_ERROR;
      return null;
    case 5:
      // Project B §2: a mini-event claims exactly one room; a full event may skip this step.
      if (state.seatingMode === "mini" && state.roomIds.length !== 1) return "Изберете една сала";
      // Every full-capacity room needs its starting layout resolved (picked or built) before moving on.
      if (ownLayouts && state.seatingMode === "full" && state.roomIds.some((id) => !state.roomLayouts[id])) {
        return "Изберете или создајте распоред за секоја избрана сала";
      }
      return null;
    // case 6 (menu) has no required fields — a staff member may decide the menu later.
    case 7:
      return depositExceedsTotal(state.totalPrice, state.depositPaid) ? DEPOSIT_OVER_TOTAL_ERROR : null;
    case 8: {
      const first = organizerStepError({ fullName: state.orgName, email: state.orgEmail, username: state.username, password: state.password });
      if (first) return first;
      const second = state.organizer2;
      if (!second) return null;
      const secondError = organizerStepError(second);
      if (secondError) return `Втор организатор: ${secondError[0].toLowerCase()}${secondError.slice(1)}`;
      if (state.username.trim().toLowerCase() === second.username.trim().toLowerCase()) return "Двајцата организатори мора да имаат различно корисничко име.";
      if (state.orgParty && state.orgParty === second.party) return "Оваа улога е веќе зафатена.";
      return null;
    }
    case 9: {
      const result = parseCoupleContacts({
        contact_email: state.contactEmail,
        contact_phone: state.contactPhone,
        contact_email_2: state.contactEmail2,
      });
      return result.ok ? null : result.error;
    }
    default:
      return null;
  }
}

/** Who the couple-login credentials are actually for — a wedding's couple, or whoever organized anything else. */
export function wizardWho(type: EventType | null): string {
  return type === "wedding" ? "младенците" : "организаторите";
}

/** [title, subtitle] for each of the 10 steps, worded around the event type where it reads better. */
export function wizardStepTitles(type: EventType | null): [string, string][] {
  const who = wizardWho(type);
  const isWedding = type === "wedding";
  return [
    ["Каков настан славиме?", "Изберете го типот на прославата"],
    ["Цел простор или дел од него?", "Ова одлучува како ќе работи седењето за овој настан"],
    [isWedding ? "Кои се младенците?" : "Како се вика прославата?", "Ова име ќе стои на врвот на нивната страница"],
    ["Кога е големиот ден?", "Датум и време на почеток и крај"],
    ["Колку гости очекувате?", "Отприлика е доволно, бројот може да се смени подоцна"],
    ["Каде ќе биде настанот?", "Изберете простории и распоред на маси"],
    ["Што ќе се служи?", "Изберете мени за гостите"],
    ["Колку чини настанот?", "Опционално, за да го следите плаќањето"],
    ["Организатор", `Со овие податоци организаторот се најавува и го планира настанот${isWedding ? " (младенците)" : ""}`],
    ["Како да ги контактираме?", `Контакт на ${who}`],
  ];
}
