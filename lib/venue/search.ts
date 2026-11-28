// What the venue's search box (Настани, Резервации) typed, read into the
// parts the database search understands (0185 venue_search_events /
// venue_search_reservations): name/hall words, a phone's digits and a date.

/** Longer text is cut: nobody types a 60-letter name, and it bounds the query. */
export const SEARCH_MAX_LENGTH = 60;
/** At most this many words are matched (each one must appear). */
const MAX_WORDS = 6;
/** Rows a search returns; "прецизирајте" past that. */
export const SEARCH_RESULT_LIMIT = 50;

export interface ParsedSearch {
  /** Lowercase words, each of which must appear in the name or the hall. */
  words: string[];
  /** Each word in the other script (Latin ↔ Cyrillic), same position; the word itself when there is none. */
  alts: string[];
  /** A phone's digits without the leading 0 / +389, or null when the text isn't a phone. */
  digits: string | null;
  /** A typed date: "12.06.2027", "12.06", "12/6", "2027-06-12". */
  date: { day: number; month: number; year: number | null } | null;
}

const LATIN_TO_CYRILLIC: [string, string][] = [
  ["dzh", "џ"], ["dž", "џ"], ["gj", "ѓ"], ["kj", "ќ"], ["lj", "љ"], ["nj", "њ"], ["dz", "ѕ"],
  ["zh", "ж"], ["ch", "ч"], ["sh", "ш"], ["ž", "ж"], ["č", "ч"], ["š", "ш"], ["ć", "ќ"], ["đ", "ѓ"],
  ["a", "а"], ["b", "б"], ["c", "ц"], ["d", "д"], ["e", "е"], ["f", "ф"], ["g", "г"], ["h", "х"],
  ["i", "и"], ["j", "ј"], ["k", "к"], ["l", "л"], ["m", "м"], ["n", "н"], ["o", "о"], ["p", "п"],
  ["q", "к"], ["r", "р"], ["s", "с"], ["t", "т"], ["u", "у"], ["v", "в"], ["w", "в"], ["x", "кс"],
  ["y", "ј"], ["z", "з"],
];

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", ѓ: "gj", е: "e", ж: "zh", з: "z",
  ѕ: "dz", и: "i", ј: "j", к: "k", л: "l", љ: "lj", м: "m", н: "n", њ: "nj",
  о: "o", п: "p", р: "r", с: "s", т: "t", ќ: "kj", у: "u", ф: "f", х: "h",
  ц: "c", ч: "ch", џ: "dzh", ш: "sh",
};

/** "marko" → "марко", "Марко" → "marko"; text with neither script comes back unchanged. */
export function otherScript(word: string): string {
  const lower = word.toLowerCase();
  if (/[Ѐ-ӿ]/.test(lower)) return lower.split("").map((ch) => CYRILLIC_TO_LATIN[ch] ?? ch).join("");
  if (!/[a-zčšžćđ]/.test(lower)) return lower;
  let out = "";
  for (let i = 0; i < lower.length; ) {
    const pair = LATIN_TO_CYRILLIC.find(([latin]) => lower.startsWith(latin, i));
    if (pair) {
      out += pair[1];
      i += pair[0].length;
    } else {
      out += lower[i];
      i += 1;
    }
  }
  return out;
}

function parseDate(text: string): ParsedSearch["date"] {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const dotted = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{2}|\d{4}))?\.?$/.exec(text);
  let day: number, month: number, year: number | null;
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dotted) {
    day = Number(dotted[1]);
    month = Number(dotted[2]);
    year = dotted[3] ? Number(dotted[3].length === 2 ? `20${dotted[3]}` : dotted[3]) : null;
  } else return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { day, month, year };
}

/** The phone's digits as the database compares them (search_phone_digits). */
export function phoneSearchDigits(text: string): string | null {
  if (!/^[+\d\s()/.-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "").replace(/^(00389|389|0)/, "");
  return digits.length >= 3 ? digits : null;
}

/**
 * Reads the typed text, or null when there is nothing to search yet (under
 * two letters and neither a date nor a phone).
 */
export function parseSearchQuery(raw: string): ParsedSearch | null {
  const text = raw.trim().replace(/\s+/g, " ").slice(0, SEARCH_MAX_LENGTH);
  if (!text) return null;
  const date = parseDate(text);
  const digits = date ? null : phoneSearchDigits(text);
  const words = [...new Set(text.toLowerCase().split(" ").filter(Boolean))].slice(0, MAX_WORDS);
  if (!date && !digits && text.length < 2) return null;
  return { words, alts: words.map(otherScript), digits, date };
}
