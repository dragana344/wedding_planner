import type {
  FixedElement,
  EventLayoutElement,
  EventLayoutElementInput,
} from "@/lib/venue/floorplan";
import type { RoomSeating, SeatInput, SeatingProposalView } from "@/lib/seating/types";
import type { RoomPreset } from "@/lib/venue/room-presets";
import type { ProposalSnapshotElement } from "@/lib/seating/proposals";

export interface SeatingActions {
  listFixedElements: (roomId: string) => Promise<FixedElement[]>;
  listLayoutElements: (eventId: string, roomId: string) => Promise<EventLayoutElement[]>;
  initializeFromStandard: (eventId: string, roomId: string) => Promise<EventLayoutElement[]>;
  addElement: (input: EventLayoutElementInput) => Promise<EventLayoutElement>;
  moveElement: (id: string, xCm: number, yCm: number) => Promise<EventLayoutElement>;
  resizeElement: (id: string, widthCm: number, lengthCm: number) => Promise<EventLayoutElement>;
  rotateElement: (id: string, rotationDeg: number) => Promise<EventLayoutElement>;
  /** Free table label, e.g. "Кумови" or "12" (B4). Null clears it back to "Маса N". */
  relabelElement?: (id: string, label: string | null) => Promise<EventLayoutElement>;
  deleteElement: (id: string) => Promise<void>;
  revertToStandard: (eventId: string, roomId: string) => Promise<EventLayoutElement[]>;
  /** Venue only: a manual escape hatch alongside "revert to standard" —
   * swaps this event's room layout for a copy of one of the room's saved
   * presets (Распоред на маси → room → "Уреди распоред на масите"). */
  listPresets?: (roomId: string) => Promise<RoomPreset[]>;
  loadPreset?: (eventId: string, roomId: string, presetId: string) => Promise<EventLayoutElement[]>;
  captureSnapshot: (eventId: string, roomId: string) => Promise<void>;
  undo: (eventId: string, roomId: string) => Promise<EventLayoutElement[]>;
  /** Organizer-only: when present, this editor is working on a private draft
   * rather than the shared live layout, and the confirm toggle renders.
   * Absent for staff, whose edits stay live and unaffected either way. */
  getConfirmedAt?: (eventId: string, roomId: string) => Promise<string | null>;
  /** Couple only: sends the current draft to the venue as a pending proposal (Project A §5). */
  confirm?: (eventId: string, roomId: string) => Promise<void>;
  unconfirm?: (eventId: string, roomId: string) => Promise<void>;
  /** Couple only: copies the event's frozen baseline (§3) into the draft. */
  resetToBaseline?: (eventId: string, roomId: string) => Promise<EventLayoutElement[]>;
  /** Venue only: sends the current live layout to the couple as a pending proposal (§5). */
  sendProposal?: (eventId: string, roomId: string) => Promise<SeatingProposalView>;
  /** Both sides: list this room's send/approve/reject history (§5). */
  listProposals?: (eventId: string, roomId: string) => Promise<SeatingProposalView[]>;
  approveProposal?: (proposalId: string) => Promise<void>;
  rejectProposal?: (proposalId: string, note: string | null) => Promise<void>;
  /** Fix #3: the before/after a proposal represents, for the two small
   * floor-plan previews on its row. Absent: no "Прегледај промени" toggle. */
  getProposalDiff?: (proposalId: string) => Promise<{ before: ProposalSnapshotElement[]; after: ProposalSnapshotElement[] }>;
  /** Multi-step history (0072). Absent: only the single legacy undo. */
  redo?: (eventId: string, roomId: string) => Promise<EventLayoutElement[]>;
  getHistoryState?: (eventId: string, roomId: string) => Promise<{ canUndo: boolean; canRedo: boolean }>;
  /** Table groups (B3): returns the room's elements afterwards. */
  group?: (eventId: string, roomId: string, elementIds: string[]) => Promise<EventLayoutElement[]>;
  ungroup?: (eventId: string, roomId: string, groupId: string) => Promise<EventLayoutElement[]>;
  /** Seat lists per table (S3). Absent: no seat panel. */
  getRoomSeating?: (eventId: string, roomId: string) => Promise<RoomSeating>;
  /** Couple only: replaces one table's list and returns the room's fresh seating. */
  saveTableSeats?: (roomId: string, elementId: string, seats: SeatInput[], expected: SeatInput[]) => Promise<RoomSeating>;
  /** Couple only: the guest rail's drag-and-drop — assigns (no `from`) or moves
   * (with `from`) one guest to one seat, atomically. Returns the room's fresh seating. */
  moveSeat?: (
    roomId: string,
    guestId: string,
    to: { elementId: string; seatNumber: number },
    from?: { elementId: string; seatNumber: number },
  ) => Promise<RoomSeating>;
}

/** What every piece of the seating editor needs to talk to the server and to
 * report a failure. `setError` is the page's one shared error line. */
export interface SeatingBase {
  actions: SeatingActions;
  eventId: string;
  roomId: string;
  setError: (message: string | null) => void;
}

/** The venue look is the plain page; the couple look is the ivory/gold page. */
export type SeatingLook = "venue" | "couple";

/** Pill style shared by the venue look's tool row. */
export const PALETTE_BUTTON_CLASS =
  "rounded-full border border-neutral-200 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:border-lilac-dark hover:text-lilac-dark disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-neutral-200 disabled:hover:text-neutral-700";
