/**
 * A number with its noun in Macedonian: 1 гостин, 2 гости, 11 гости, 21 гостин.
 * The singular goes with every number ending in 1 except 11.
 */
export function countOf(n: number, one: string, many: string): string {
  return `${n} ${wordFor(n, one, many)}`;
}

/** Only the noun, for when the number is shown apart from it. */
export function wordFor(n: number, one: string, many: string): string {
  const abs = Math.abs(n);
  return abs % 10 === 1 && abs % 100 !== 11 ? one : many;
}
