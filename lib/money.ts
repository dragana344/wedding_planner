// Numbers as people write them in Macedonian, with a dot for the thousands.
// Formatted by hand, not with Intl: Node and browsers group mk-MK numbers
// differently, which breaks hydration in client components.

/** A whole number: "6.120". */
export function formatCount(n: number): string {
  const digits = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${n < 0 ? "-" : ""}${digits}`;
}

/** An amount in denars: "120.000 ден". The space never breaks, so the unit stays with its number. */
export function formatDen(amount: number): string {
  return `${formatCount(Math.round(amount))}\u00a0ден`;
}

/** Like formatDen, with the two decimals when there are any: "4.500,50 ден", "4.500 ден". */
export function formatDenExact(amount: number): string {
  const cents = Math.round(Math.abs(amount) * 100);
  if (cents % 100 === 0) return formatDen(amount);
  return `${amount < 0 ? "-" : ""}${formatCount(Math.floor(cents / 100))},${String(cents % 100).padStart(2, "0")}\u00a0ден`;
}
