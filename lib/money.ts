// Amounts in Macedonian denars as people write them: "120.000 ден".
// Formatted by hand, not with Intl: Node and browsers group mk-MK numbers
// differently, which breaks hydration in client components.
export function formatDen(amount: number): string {
  const rounded = Math.round(amount);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${rounded < 0 ? "-" : ""}${digits} ден`;
}

/** Like formatDen, with the two decimals when there are any: "4.500,50 ден", "4.500 ден". */
export function formatDenExact(amount: number): string {
  const cents = Math.round(Math.abs(amount) * 100);
  if (cents % 100 === 0) return formatDen(amount);
  const whole = formatDen(Math.floor(cents / 100)).replace(" ден", "");
  return `${amount < 0 ? "-" : ""}${whole},${String(cents % 100).padStart(2, "0")} ден`;
}
