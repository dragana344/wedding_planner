// Options for the printable album QR cards (C4), read from the page's query
// string. A plain module, not the client component: the server page calls it.

export type PrintFormat = "a6" | "a5" | "a4";
export type PrintOptions = { format: PrintFormat; count: number; numbered: boolean };

const DEFAULT_COUNT = 8;
export const MAX_PRINT_COUNT = 60;

function parseFormat(raw: string | undefined): PrintFormat {
  return raw === "a4" || raw === "a5" ? raw : "a6";
}

/** Reads ?format=a6|a5|a4&count=1..60&numbered=1, falling back to eight A6 cards. */
export function parsePrintOptions(params: Record<string, string | string[] | undefined>): PrintOptions {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const raw = Number.parseInt(one(params.count) ?? "", 10);
  const count = Number.isNaN(raw) ? DEFAULT_COUNT : Math.min(MAX_PRINT_COUNT, Math.max(1, raw));
  return { format: parseFormat(one(params.format)), count, numbered: one(params.numbered) === "1" };
}
