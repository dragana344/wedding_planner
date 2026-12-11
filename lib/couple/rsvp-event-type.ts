// Which RSVP questions an event type asks. Pure: shared by the invitation
// page, the form and the RSVP API, so the two can't disagree.

/**
 * Every invitation asks about allergies / special food, whatever the event
 * type (weddings included, 2026-12-11): the kitchen needs it for any event.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function eventAsksAllergies(eventType: string | null | undefined): boolean {
  return true;
}
