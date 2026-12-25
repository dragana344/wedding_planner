/**
 * The dot between facts on one line: ["Голема сала", "120 гости"].join(DOT).
 * It is tied to the fact before it (no-break space), so a wrapped line never
 * starts with a dot.
 */
export const DOT = "\u00a0· ";

/**
 * Words that stay on one line together: oneLine("18:00 – 01:00"), oneLine("120 гости").
 * A browser may still break after a dash, whatever space follows it, so a word
 * joiner (an invisible character that forbids the break) goes there.
 */
export function oneLine(text: string): string {
  return text.replace(/ /g, "\u00a0").replace(/–\u00a0/g, "–\u2060\u00a0");
}

/**
 * A text as a person would type it into a search box: small letters and plain
 * spaces, without the invisible characters above. For both sides of the comparison.
 */
export function asTyped(text: string): string {
  return text.replace(/\u2060/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}
