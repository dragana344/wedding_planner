/**
 * The text on a table or element of the hall plan, fitted to the size it is
 * drawn at. A plan shown whole on a phone or a small laptop draws a table 23 to
 * 35 px wide; its name and seats at full size ran over the rim and onto the
 * floor, white on beige. Here a table keeps its name on one line and its seats
 * while they fit, then its number; any other name goes on two lines, gets
 * smaller, and only then is shortened. Pure arithmetic, so it is testable
 * without a layout.
 */

/** One line: its text, size and weight, and how far its middle is from the middle of the shape. */
export type PlanLine = { text: string; size: number; weight: 600 | 700; dy: number };

export type PlanText = {
  label: PlanLine[];
  /** The seats under the name, e.g. "7/10". */
  badge: PlanLine | null;
  /** Written along a narrow upright element. */
  vertical: boolean;
  /** Something of the name or the seats was left out. */
  short: boolean;
};

type Row = Omit<PlanLine, "dy">;

const LINE_EM = 1.2;
/** Half the height of a capital letter or a digit. */
const HALF_EM = 0.36;
const NAME_PX = 11;
const SEATS_PX = 10;
/** The names the panel gives to tables: "7", "7 (10)", "Маса 7", "Маса 7 (10)". */
const NUMBERED = /^((?:Маса\s+)?(\d+))(?:\s*(\(\d+\)))?$/;

/** Widths of Manrope 600 in em, never less than the letter itself: SVG text cannot be measured before it is drawn. */
const WIDTHS: [RegExp, number][] = [
  [/[ЉЊ]/, 1.1],
  [/[ЖШЩЮW]/, 0.94],
  [/[МљњM]/, 0.86],
  [/[жмфшщюДЏmw]/, 0.79],
  [/[А-ЯЃЅЈЌA-Z]/, 0.75],
  [/\d/, 0.63],
  [/[…]/, 0.7],
  [/[/().,:'"-]/, 0.44],
  [/\s/, 0.2],
  [/ј/, 0.29],
];
const em = (text: string) =>
  // One digit counts as two, so that tables 9 and 10, or 8/10 and 10/10, look the same.
  [...text.replace(/\d+/g, (d) => d.padStart(2, "0"))].reduce((sum, c) => sum + (WIDTHS.find(([is]) => is.test(c))?.[1] ?? 0.62), 0);

/** Two lines, broken between words so that the longer one is as short as it can be. */
function twoLines(name: string): string[] | null {
  let best: string[] | null = null;
  const longer = (pair: string[]) => Math.max(...pair.map(em));
  for (const space of name.matchAll(/\s+|(?<=\/)/g)) {
    const pair = [name.slice(0, space.index), name.slice(space.index + space[0].length)];
    if (pair[0] && pair[1] && (!best || longer(pair) <= longer(best))) best = pair;
  }
  return best;
}

/** The lines one under the other around the middle, or null when one of them would reach over the edge. */
function place(rows: Row[], round: boolean, halfW: number, halfH: number): PlanLine[] | null {
  let y = rows.reduce((sum, r) => sum + r.size * LINE_EM, 0) / -2;
  const lines: PlanLine[] = [];
  for (const row of rows) {
    const dy = y + (row.size * LINE_EM) / 2;
    y += row.size * LINE_EM;
    const reach = Math.abs(dy) + row.size * HALF_EM;
    const room = reach > halfH ? 0 : round ? Math.sqrt(halfH * halfH - reach * reach) : halfW;
    if ((em(row.text) * row.size) / 2 > room) return null;
    lines.push({ ...row, dy });
  }
  return lines;
}

export function fitPlanText({
  label,
  badge,
  shape,
  width,
  height,
  inset,
  scale = 1,
}: {
  label: string | null;
  badge?: string;
  shape: "rect" | "circle";
  /** Drawn size in the canvas's pixels (a circle is as wide as `width`). */
  width: number;
  height: number;
  /** What the outline takes off each side. */
  inset: number;
  /** The CSS scale a parent puts on the canvas. A plan shrunk by it keeps text of a readable size on the screen. */
  scale?: number;
}): PlanText {
  const shrink = Math.min(1, scale);
  const halfW = (width / 2 - inset) * shrink;
  const halfH = shape === "circle" ? halfW : (height / 2 - inset) * shrink;
  const upright = shape === "rect" && height > width * 1.5;

  const name = label?.trim() ?? "";
  const [, tableName, number, seatsInName] = NUMBERED.exec(name) ?? [];
  const seats: Row[] = badge ? [{ text: badge, size: SEATS_PX, weight: 600 }] : [];
  const named = (size: number) =>
    [[name], seatsInName ? [tableName, seatsInName] : number ? null : twoLines(name)].flatMap((texts) => (texts ? [texts.map((text): Row => ({ text, size, weight: 600 }))] : []));
  const numbered = (size: number): Row => ({ text: number, size, weight: 700 });

  // From the fullest to the shortest; each step is tried across, then along an upright element.
  const steps: Row[][][] = [];
  if (!name) steps.push([seats]);
  else if (name !== number) steps.push(...(number ? [NAME_PX, 10] : [NAME_PX]).map((size) => named(size).map((rows) => [...rows, ...seats])));
  if (number) {
    const large = Math.min(20, Math.max(12, halfW * 0.5));
    steps.push([[numbered(large), ...seats]], ...[large, 12, 11, 10, 9, 8].map((size) => [[numbered(size)]]));
  } else if (name) {
    steps.push(...[10, 9].map((size) => named(size).map((rows) => [...rows, ...seats])));
    steps.push(...[NAME_PX, 10, 9, 8].map(named));
    for (let letters = name.length - 1; letters >= 2; letters--) steps.push([[{ text: `${name.slice(0, letters).trimEnd()}…`, size: 9, weight: 600 }]]);
  }

  for (const step of steps) {
    for (const vertical of upright && !number ? [false, true] : [false]) {
      for (const rows of step) {
        const lines = place(rows, shape === "circle", vertical ? halfH : halfW, vertical ? halfW : halfH);
        if (!lines?.length) continue;
        const sized = lines.map((l) => ({ ...l, size: l.size / shrink, dy: l.dy / shrink }));
        const hasSeats = seats.length > 0 && rows.at(-1) === seats[0];
        const written = rows.slice(0, hasSeats ? -1 : undefined);
        return {
          label: hasSeats ? sized.slice(0, -1) : sized,
          badge: hasSeats ? sized[sized.length - 1] : null,
          vertical,
          short: hasSeats !== (seats.length > 0) || written.map((r) => r.text).join("").replace(/\s/g, "") !== name.replace(/\s/g, ""),
        };
      }
    }
  }
  return { label: [], badge: null, vertical: false, short: !!name || !!badge };
}
