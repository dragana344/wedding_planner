import type { CoupleContactsInput } from "@/lib/venue/event-contacts";
import type { SeenSection } from "@/lib/changes/types";
import type { MenuSubmission } from "@/lib/menu-numbers";
import type { SnapshotElement } from "@/lib/venue/room-presets";

/** Lifecycle of an event as tracked by venue staff. Mirrors the DB check constraint. */
export type EventStatus =
  | "preparation"
  | "confirmed"
  | "in_progress"
  | "completed"
  | "cancelled";

/** Drives icon and colour coding across the calendar and event lists. */
export type EventType =
  | "wedding"
  | "birthday"
  | "baptism"
  | "graduation"
  | "corporate"
  | "anniversary"
  | "family"
  | "conference"
  | "presentation"
  | "seminar"
  | "team_building"
  | "new_year"
  | "school"
  | "baby_shower"
  | "other";

export interface EventMenuItem {
  id: string;
  name: string;
  course: string;
  photo_path: string | null;
}

export interface EventMenu {
  id: string;
  name: string;
  /** An event-only menu built by the manager (menu_templates.event_id set). */
  isCustom: boolean;
  items: EventMenuItem[];
}

export interface EventDetail {
  id: string;
  couple_names: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  status: EventStatus;
  event_type: EventType;
  /** An "Друго" event's own type name (0148), e.g. "Прослава за 20 години брак". */
  event_type_label?: string | null;
  guest_count_estimate: number | null;
  /** When the event was created: the menu-numbers timeline is counted from it. */
  created_at: string;
  /** Every menu linked to the event (event_menu_templates), custom ones included. */
  menus: EventMenu[];
  room_ids: string[];
  hasShowcasePhotos: boolean;
  seatedCount: number;
  contact_email: string | null;
  contact_email_2: string | null;
  contact_phone: string | null;
  total_price: number | null;
  deposit_paid: number | null;
  /** 0187: "Платено вкупно", the deposit included; null = only the deposit so far. Private, like total_price. */
  amount_paid?: number | null;
  /** 0182: the per-guest price and guest count the total was agreed on (price calculator); null when typed by hand. Private, like total_price. */
  price_per_guest?: number | null;
  contracted_guests?: number | null;
  /** 0182: confirmed people (private route only), for "Конечно" while no numbers were sent. */
  confirmed_people?: number | null;
  /** Of `confirmed_people`: children eating no meal, not priced (private route only). */
  confirmed_no_meal?: number | null;
  /** Sections the couple changed (or numbers they sent) that the venue hasn't seen yet. */
  unseenSections: SeenSection[];
  /** What the couple sent the venue: the newest sending and the one before it. */
  menuNumbers: { latest: MenuSubmission | null; previous: MenuSubmission | null };
  /** Project A §4: null follows venues.couple_seating_self_edit_enabled; true/false overrides it for this event. */
  seating_self_edit_enabled: boolean | null;
  /** Project B §1: 'mini' claims part of a room's capacity (a linked reservations row), 'full' claims the whole room. */
  seating_mode: "full" | "mini";
  /** 0180: this event's own guest answer deadline; null follows the venue's "N days before". */
  rsvp_deadline?: string | null;
  /** 0180: the venue's "N days before the event" default. */
  rsvp_deadline_days?: number;
  /** 0181: confirmed guests who still have to choose their menus (2+ menus only). */
  menuChoicePending?: number;
}

export type EventPrivateDetails = Pick<
  EventDetail,
  | "id"
  | "contact_email"
  | "contact_email_2"
  | "contact_phone"
  | "total_price"
  | "deposit_paid"
  | "amount_paid"
  | "price_per_guest"
  | "contracted_guests"
  | "confirmed_people"
  | "confirmed_no_meal"
>;

/** Which of a venue's events a details query reads (every filter optional). */
export interface EventDetailsQuery {
  /** event_date on or after / on or before / strictly before (ISO dates). */
  from?: string;
  to?: string;
  before?: string;
  ids?: string[];
  /** Leave out cancelled events. */
  activeOnly?: boolean;
  /** By date (then start time, then id, so pages line up); "desc" is newest first. */
  order?: "asc" | "desc";
}

export interface EventBasic {
  id: string;
  venue_id: string;
  couple_names: string;
  event_date: string;
  /** For "has it ended" (decision 4). */
  start_time: string | null;
  end_time: string | null;
  guest_count_estimate: number | null;
  seating_mode: "full" | "mini";
}

export interface CreateEventInput {
  venue_id: string;
  couple_names: string;
  event_date: string;
  /** Optional at creation — staff often book a date before pinning the hours. */
  start_time?: string | null;
  end_time?: string | null;
  event_type?: EventType;
  /** An "Друго" event's own type name (0148); dropped for any other type. */
  event_type_label?: string | null;
  status?: EventStatus;
  guest_count_estimate?: number | null;
  room_ids: string[];
  /** The menus linked to the event, in order; may be empty. */
  menu_template_ids: string[];
  /** A21: required, saved with the event. */
  contacts: CoupleContactsInput;
  /** Optional, set in the same insert as the rest of the event — folded in
   * here (rather than a follow-up updateEventFinance call) specifically so
   * creating a deliberately backdated event with its finance figures
   * already known doesn't trip the past-event write lock that call now has
   * (security review finding: past events are read-only, enforced
   * server-side — see assertEventNotEnded/PastEventError in lib/venue/event-update.ts). An insert
   * has no "past" state to violate; only *editing* an existing event does. */
  total_price?: number | null;
  deposit_paid?: number | null;
  /** 0182: set when the total came from the per-guest calculator (written right after the insert). */
  price_per_guest?: number | null;
  contracted_guests?: number | null;
  /** Legacy shared login (0217: optional once `organizers` is sent, and then
   * ignored). Security review fix: it is created here, server-side, in the
   * same call as the event row — create_event_credentials' direct
   * `authenticated` grant was revoked (0111) since it let any staff session
   * mint a couple login with a password of their own choosing. */
  credentials?: { username: string; password: string };
  /** 0217: the event's organizers (1 or 2; for a wedding the bride and the
   * groom), each with their own login. The wizard always sends these. When
   * given they are validated here and `credentials` is ignored: the event is
   * created with a throwaway shared login. The organizers themselves are made
   * (and the throwaway login retired) by finishEventOrganizers in
   * lib/venue/event-organizers-server.ts, which the API route calls right
   * after this: that part needs the server-only service-role client, so it
   * cannot live in this module (client components import it). */
  organizers?: NewEventOrganizer[];
  /** Which elevated manager created this event, for the couple-credentials audit row (0133). */
  managerName?: string | null;
  /** Project A §1: 'full' claims the whole room; 'mini' (Project B) shares capacity. Defaults to 'full' (see migration 0136's note on the column default). */
  seating_mode?: "full" | "mini";
  /** The manager's chosen starting layout per room (a saved preset's
   * snapshot, or one built from scratch), keyed by room_id — resolved in
   * the wizard before submit. Omitted keeps create_event_full's old
   * behaviour of auto-copying the room's live template (0141). */
  room_layouts?: Record<string, SnapshotElement[]>;
}

export interface NewEventOrganizer {
  full_name: string;
  email: string;
  phone?: string;
  /** Weddings: "bride" or "groom" label; one each. */
  party?: "bride" | "groom" | "" | null;
  username: string;
  password: string;
}

export interface UpdateEventInput {
  couple_names: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  status: EventStatus;
  event_type: EventType;
  /** An "Друго" event's own type name (0148); cleared for any other type. */
  event_type_label?: string | null;
  guest_count_estimate: number | null;
  room_ids: string[];
  /** The menus the editing window linked / unlinked, relative to what it saw —
   * never the full list, so a menu added elsewhere meanwhile survives the save. */
  added_menu_ids: string[];
  removed_menu_ids: string[];
  /** Project A §4: null follows the venue-wide switch; true/false overrides it. */
  seating_self_edit_enabled: boolean | null;
  /** 0180: this event's own guest answer deadline (null: the venue's default); left out, it is kept. */
  rsvp_deadline?: string | null;
  /** 0186: a mini event's tables — required when it moves to another hall
   * and already had tables there; left out keeps them. */
  table_ids?: string[] | null;
}

export interface EventContactInfo {
  contact_email: string | null;
  contact_email_2: string | null;
  contact_phone: string | null;
}

export interface EventFinanceInfo {
  total_price: number | null;
  deposit_paid: number | null;
  /** 0182: left out = unchanged; null = the total was typed by hand (no per-guest comparison). */
  price_per_guest?: number | null;
  contracted_guests?: number | null;
  /** 0187: "Платено вкупно", the deposit included; null = only the deposit so far. Left out = unchanged. */
  amount_paid?: number | null;
}
