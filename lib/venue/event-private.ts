import type { EventDetail } from "@/lib/venue/event-types";

/**
 * The couple's contact details and the event's money — manager/owner only
 * (migration 0117 withholds these columns from plain staff sessions). Read
 * only server-side with the service-role client, behind an elevation check.
 */
export const EVENT_PRIVATE_COLUMNS = "contact_email, contact_email_2, contact_phone, total_price, deposit_paid, amount_paid, price_per_guest, contracted_guests";

/** Clears the private fields — what a plain staff session is given. */
export function withoutPrivateDetails<T extends EventDetail>(event: T): T {
  return {
    ...event,
    contact_email: null,
    contact_email_2: null,
    contact_phone: null,
    total_price: null,
    deposit_paid: null,
    amount_paid: null,
    price_per_guest: null,
    contracted_guests: null,
    confirmed_people: null,
    confirmed_no_meal: null,
  };
}
