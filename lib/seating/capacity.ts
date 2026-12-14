// The seats the guest count is compared with: every table's seats except the
// crew table's (0143: band/photographer/vendor staff, "not a guest table").
// The couple's table and the head table seat people of the event and count.
// Pure: the couple's summary, the venue's event list and the seating page
// all count the same way.

export type CapacityElement = {
  element_type: string;
  table_role?: string | null;
  seats: number | null | undefined;
};

export function guestSeatCapacity(elements: readonly CapacityElement[]): number {
  return elements
    .filter((el) => el.element_type === "table" && el.table_role !== "crew")
    .reduce((sum, el) => sum + (el.seats ?? 0), 0);
}
