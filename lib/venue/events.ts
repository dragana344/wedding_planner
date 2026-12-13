// The venue's events, as one import path. The code lives in the event-*.ts
// modules next to this file, cut by what changes together:
//   event-types.ts   the types (no imports of Supabase or logging)
//   event-private.ts the private columns and who may see them (pure)
//   event-reads.ts   every read: lists, detail, counts, private details,
//                    the wizard's calendar reads, the venue-staff check
//   event-create.ts  createEvent and the organizers' checks
//   event-update.ts  writes to an existing event: the full edit, status,
//                    contact, finance, delete, the end lock and its errors
// Everything is re-exported here unchanged; new code may import the module it
// needs directly.
export type {
  CreateEventInput,
  EventBasic,
  EventContactInfo,
  EventDetail,
  EventDetailsQuery,
  EventFinanceInfo,
  EventMenu,
  EventMenuItem,
  EventPrivateDetails,
  EventStatus,
  EventType,
  NewEventOrganizer,
  UpdateEventInput,
} from "@/lib/venue/event-types";
export { EVENT_PRIVATE_COLUMNS, withoutPrivateDetails } from "@/lib/venue/event-private";
export {
  countEventsByDate,
  getEventById,
  getEventCounts,
  getEventDetail,
  isVenueStaffForEvent,
  listEventPrivateDetails,
  listEventsInRange,
  listEventsPage,
  listEventsWithDetails,
  listFullyBookedDatesByRoom,
} from "@/lib/venue/event-reads";
export { createEvent, validateNewEventOrganizers } from "@/lib/venue/event-create";
export {
  EventNotFoundError,
  PastEventError,
  assertEventNotEnded,
  deleteEvent,
  updateEvent,
  updateEventContactInfo,
  updateEventFinance,
  updateEventStatus,
} from "@/lib/venue/event-update";
