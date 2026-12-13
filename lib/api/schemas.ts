// lib/api/schemas.ts
//
// Thin entry point: the schemas live in lib/api/schemas/<feature>.ts and are re-exported here
// under their original names, so `import { ... } from "@/lib/api/schemas"` keeps working.
// Do not add an index.ts to lib/api/schemas/: this file would then shadow it ambiguously.
// The list is explicit on purpose: the modules also export helpers shared between them
// (name, optionalText, cm, ...) that are not part of this public surface.
//
// Original header:
//
// Request schemas for every API route (SEC-004). Each route declares the
// shape of its JSON body / dynamic params here, and the handler wrapper
// (lib/api/handler.ts) rejects anything else with a 400 *before* any
// database call is made.
//
// Conventions:
// - `z.object` strips unknown keys, so only whitelisted fields ever reach a
//   lib function (and from there an insert/update).
// - Optional text fields accept `string | null | undefined` exactly as the
//   routes did before; routes keep their own `|| null` / `?? default`
//   normalisation so valid input produces the same writes as before.
// - Issues use the route's default invalid-input message unless a schema
//   attaches its own (`{ error: "..." }`), which lets a route keep a message
//   it already returned for that field before validation existed.
// - Caps are generous: they bound abuse, not normal use. Names/titles/labels
//   200 chars, free-text notes/messages 5000, the notes page body 50 000,
//   party size 1..50, quantities 1..100 000, money 0..1e12.

export {
  INVALID_INPUT_ERROR,
  INVALID_ID_ERROR,
  INVALID_JSON_ERROR,
  ROOM_ID_REQUIRED_ERROR,
} from "@/lib/api/schemas/messages";
export {
  NAME_MAX,
  TEXT_MAX,
  NOTE_CONTENT_MAX,
  PARTY_SIZE_MAX,
  QUANTITY_MAX,
  MONEY_MAX,
  ID_LIST_MAX,
  UUID_RE,
  isUuid,
  assertUuids,
  uuid,
  newPassword,
  SLUG_RE,
  loadedUpdatedAt,
} from "@/lib/api/schemas/primitives";
export {
  idParams,
  subtaskParams,
  slugParams,
  roomIdQuery,
} from "@/lib/api/schemas/params";
export {
  AGENDA_AUDIENCES,
  agendaCreateBody,
  agendaUpdateBody,
  checklistCreateBody,
  checklistUpdateBody,
  subtaskCreateBody,
  subtaskUpdateBody,
  contactInfoBody,
  GUEST_COUNT_ERROR,
  guestCountBody,
  locationBody,
  locationUpdateBody,
  noteBody,
  noteUpdateBody,
} from "@/lib/api/schemas/couple-planner";
export {
  BUDGET_CATEGORY_IDS,
  BUDGET_PAID_BY_MAX,
  BUDGET_PAYMENT_NOTE_MAX,
  budgetItemBody,
  budgetItemUpdateBody,
  budgetPaymentParams,
  budgetPaymentBody,
  budgetPaymentUpdateBody,
} from "@/lib/api/schemas/couple-budget";
export {
  RSVP_STATUSES,
  GUEST_SIDES,
  GUEST_GROUP_MAX,
  GUEST_ATTENDANCES,
  guestCreateBody,
  guestGroupAttendanceBody,
  guestUpdateBody,
  INVITATION_CHANNELS,
  guestsSentBody,
  guestsEmailBody,
  reminderBody,
  menuNumbersSendBody,
  guestImportBody,
  INVITATION_MESSAGE_MAX,
  invitationBody,
} from "@/lib/api/schemas/couple-guests";
export {
  organizerCreateBody,
  organizerProfileBody,
} from "@/lib/api/schemas/organizers";
export {
  LAYOUT_ELEMENT_TYPES,
  TABLE_ROLES,
  seatingElementCreateBody,
  SEATING_UPDATE_TYPE_ERROR,
  seatingElementUpdateBody,
  roomIdBody,
  seatingGroupBody,
  groupDeleteQuery,
  SEAT_DUPLICATE_ERROR,
  SEATS_MAX,
  seatsPutBody,
  seatMoveBody,
} from "@/lib/api/schemas/couple-seating";
export {
  LOGIN_REQUIRED_ERROR,
  loginBody,
  MANAGER_ELEVATION_REQUIRED_ERROR,
  managerElevationBody,
  managerDeauthorizeBody,
  ADD_MANAGER_REQUIRED_ERROR,
  addManagerBody,
  CURRENT_PASSWORD_REQUIRED_ERROR,
  changeManagerPasswordBody,
  couplePasswordChangeBody,
  regenerateEventPasswordBody,
} from "@/lib/api/schemas/accounts";
export {
  EVENT_INPUT_REQUIRED_ERROR,
  EVENT_DATE_INVALID_ERROR,
  createEventBody,
  updateEventBody,
  updateEventStatusBody,
  updateEventContactBody,
  updateEventFinanceBody,
  reservationStatusBody,
  reservationTablesBody,
  spaceCheckBody,
} from "@/lib/api/schemas/venue-events";
export {
  roomLayoutStepBody,
  roomCreateBody,
  roomPatchBody,
  tableTypeBody,
  roomElementCreateBody,
  roomElementPatchBody,
  roomPresetSaveBody,
  menuItemBody,
  menuTemplateBody,
} from "@/lib/api/schemas/venue-rooms-menus";
export {
  privacyEraseEventBody,
  privacyDeleteAccountBody,
} from "@/lib/api/schemas/venue-privacy";
export {
  RSVP_REQUIRED_ERROR,
  RSVP_INVALID_ERROR,
  RSVP_NOT_FOUND_ERROR,
  RSVP_FAILED_ERROR,
  RSVP_ANSWERS,
  rsvpBody,
  coupleAnswerBody,
  answerResolveBody,
  seatLookupBody,
} from "@/lib/api/schemas/rsvp";
export {
  CONTACT_REQUIRED_ERROR,
  CONTACT_TOO_LONG_ERROR,
  contactMessageBody,
  DEMO_REQUIRED_ERROR,
  DEMO_EMAIL_ERROR,
  demoRequestBody,
  SUPPORT_TICKET_REQUIRED_ERROR,
  supportTicketBody,
  SUPPORT_REPLY_REQUIRED_ERROR,
  supportReplyBody,
  venueTicketStatusBody,
} from "@/lib/api/schemas/contact-support";
export {
  parseInput,
} from "@/lib/api/schemas/parse";
export type { ParseResult } from "@/lib/api/schemas/parse";
