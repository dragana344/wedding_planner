// The restaurant's table-by-table sheet, pure parts (client-safe). The venue
// never gets a guest list: it gets only seats — which table, which seat,
// which menu to bring — plus nameless totals. Rows come from the
// `event_kitchen_seats` function (0210), which carries no names or ids of
// guests. Nothing here can show an identity, because none is ever passed in.
//
// The venue sees only a COUNT of seats without a menu, never a status per
// seat: a guest who declined comes from the database as "no_choice" (0213),
// the same as one who has not answered, and a free-text (manual) seat is
// counted in the same number. Such seats are not listed seat by seat.

import { NO_MEAL_LABEL } from "./menu-numbers";

/** What the database may return for a seat. A declined guest is already "no_choice" there (0213), so there is no "declined" status. */
export type KitchenSeatStatus = "menu" | "no_meal" | "mixed" | "no_choice" | "manual";

export type KitchenPartyMenu = { menuTemplateId: string | null; menuName: string | null; count: number; noMeal: boolean };

/** One seat row as `event_kitchen_seats` returns it (camelCased). */
export type KitchenSeatRow = {
  roomId: string;
  elementId: string;
  seatNumber: number;
  status: KitchenSeatStatus;
  menuTemplateId: string | null;
  menuName: string | null;
  /** Seats of one mixed party (several menus in one party) share this number. */
  partyGroup: number | null;
  partyMenus: KitchenPartyMenu[] | null;
  allergyNote: string | null;
};

export type KitchenRoomInput = {
  roomId: string;
  roomName: string;
  /**
   * The plan's table numbering (`ord`). The restaurant identifies a table by
   * this number only: whatever name the couple typed on it is never passed in.
   * Only a table without a number (a head/couple table: `number` 0) has just
   * its name to be found by, passed as `name`.
   */
  tables: { elementId: string; number: number; name?: string | null }[];
};

/**
 * What the latest sending told the venue, for the cross-check: the REAL
 * counts per menu id (the estimate is stated apart, never compared), the
 * no-meal children, and how many people the estimate stood for.
 */
export type KitchenSent = {
  menus: { id: string; name: string; count: number }[];
  noMeal: number;
  estimated: number;
  /** People at the tables per the sending (real + estimated meals + no-meal children), as the sheet shows it. Left out: no seating-progress notice. */
  headcount?: number;
};

/** One allergy text of the event: how many confirmed guests report it and how many of them have no seat yet (nameless). */
export type KitchenAllergyRow = { text: string; total: number; unseated: number };

/** Only seats with a known menu are listed; the others are in `noChoice`. */
export type KitchenSeatLine = { seatNumber: number; label: string; status: "menu" | "no_meal" | "mixed" };

export type KitchenMixedGroup = {
  group: number;
  /** People in the whole party. */
  size: number;
  /** "2× Месо + 1× Вегетаријанско" */
  text: string;
  /** How many of the party's seats are at this table (only set per table). */
  seatsHere?: number;
};

export type KitchenTable = {
  elementId: string;
  roomId: string;
  roomName: string;
  title: string;
  /** Every occupied seat of the table, listed or not. */
  seatCount: number;
  /** Seats with a known menu; seats without one are only counted in `noChoice`. */
  seats: KitchenSeatLine[];
  /** Only from seats whose menu is certain. */
  menus: { name: string; count: number }[];
  noMeal: number;
  /** Seats without a chosen menu: not answered, declined, or added by hand. One number, no per-seat status. */
  noChoice: number;
  mixedGroups: KitchenMixedGroup[];
  /** "без глутен ×1", nameless. */
  allergies: { text: string; count: number }[];
};

export type KitchenMismatchLine = { menuId: string | null; name: string; seats: number; sent: number };

export type KitchenTablesView = {
  /** Tables with at least one seat row, in plan order (rooms by name, then table order). */
  tables: KitchenTable[];
  /** Tables of the event without any seated guest. */
  emptyTables: number;
  /** Nothing to show: no tables, or nobody seated. */
  isEmpty: boolean;
  totals: {
    seats: number;
    menus: { name: string; count: number }[];
    noMeal: number;
    /** Seats without a chosen menu (see KitchenTable.noChoice). */
    noChoice: number;
    /** Each mixed party once. */
    mixedGroups: KitchenMixedGroup[];
    /** Every confirmed guest's allergy text, seated or not (event_kitchen_allergies). */
    allergies: { text: string; count: number }[];
    /** The part of `allergies` whose guests have no seat yet. */
    unseatedAllergies: { text: string; count: number }[];
  };
  /** Per menu where seats (incl. mixed parties' own counts) and the latest sending differ; empty when they agree or nothing was sent. */
  mismatch: KitchenMismatchLine[];
  hasSent: boolean;
  /** The headcount of the latest sending the venue sees (null when nothing was sent): what the seats are compared with. */
  sentHeadcount: number | null;
  /** "Распоредот не е завршен: …" when the seats and the headcount differ; null when equal, nothing sent, or nobody seated. Non-blocking. */
  seatingNotice: string | null;
  /** People the latest sending only estimated: stated apart, not part of the comparison (0 when none). */
  sentEstimated: number;
};

/** "Маса 4", or "Маса 4 (Сала Злато)" when the event has several rooms: the only way a table is named for the restaurant. */
export function kitchenTableTitle(number: number, roomName: string | null, name?: string | null): string {
  // A table without a number (head table) is the one case where its name is all there is.
  const base = number > 0 ? `Маса ${number}` : name?.trim() || "Маса без број";
  return roomName ? `${base} (${roomName})` : base;
}

export const KITCHEN_EMPTY_MESSAGE = "Распоредот на маси сè уште не е направен - нема што да се прикаже.";

/** "3 места без избрано мени": the only way seats without a menu are shown. */
export function noChoiceText(n: number): string {
  return `${n} ${n === 1 ? "место" : "места"} без избрано мени`;
}
export const KITCHEN_MENU_FALLBACK = "Мени без име";

const collator = (a: string, b: string) => a.localeCompare(b, "mk");

export function mixedLabel(group: number | null): string {
  return group == null ? "Мешано" : `Мешано (група ${group})`;
}

function partyMenuName(m: KitchenPartyMenu): string {
  return m.noMeal ? NO_MEAL_LABEL : (m.menuName?.trim() || KITCHEN_MENU_FALLBACK);
}

/** "2× Месо + 1× Вегетаријанско" — menus ordered by name ("mk"). */
export function partyText(menus: readonly KitchenPartyMenu[]): string {
  return [...menus]
    .filter((m) => m.count > 0)
    .sort((a, b) => collator(partyMenuName(a), partyMenuName(b)))
    .map((m) => `${m.count}× ${partyMenuName(m)}`)
    .join(" + ");
}

function seatLabel(s: KitchenSeatRow & { status: "menu" | "no_meal" | "mixed" }): string {
  switch (s.status) {
    case "menu":
      return s.menuName?.trim() || KITCHEN_MENU_FALLBACK;
    case "no_meal":
      return NO_MEAL_LABEL;
    case "mixed":
      return mixedLabel(s.partyGroup);
  }
}

function tally(map: Map<string, number>, key: string, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by);
}

function sorted(map: Map<string, number>): { name: string; count: number }[] {
  return [...map.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => collator(a.name, b.name));
}

function allergyLines(map: Map<string, { text: string; count: number }>): { text: string; count: number }[] {
  return [...map.values()].sort((a, b) => collator(a.text, b.text));
}

function addAllergy(map: Map<string, { text: string; count: number }>, note: string | null) {
  const text = note?.trim().replace(/\s+/g, " ");
  if (!text) return;
  const key = text.toLocaleLowerCase("mk");
  const prev = map.get(key);
  map.set(key, { text: prev?.text ?? text, count: (prev?.count ?? 0) + 1 });
}

/** "без глутен ×2" */
export function allergyText(a: { text: string; count: number }): string {
  return `${a.text} ×${a.count}`;
}

export function mixedGroupText(g: KitchenMixedGroup): string {
  return `група од ${g.size}: ${g.text}`;
}

/** "2× Месо · 1× Деца без оброк · 3 места без избрано мени": what a table (or the whole event) needs, nameless. */
export function seatsSummary(x: { menus: readonly { name: string; count: number }[]; noMeal: number; noChoice: number }): string {
  const parts = x.menus.map((m) => `${m.count}× ${m.name}`);
  if (x.noMeal > 0) parts.push(`${x.noMeal}× ${NO_MEAL_LABEL}`);
  if (x.noChoice > 0) parts.push(noChoiceText(x.noChoice));
  return parts.join(" · ");
}

/** Groups the seat rows by table and totals them. Pure and nameless. */
export function buildKitchenTables(
  rooms: readonly KitchenRoomInput[],
  seats: readonly KitchenSeatRow[],
  sent: KitchenSent | null,
  allergyRows: readonly KitchenAllergyRow[] = [],
): KitchenTablesView {
  const known = new Set<string>();
  const order: { room: KitchenRoomInput; elementId: string; title: string }[] = [];
  for (const room of [...rooms].sort((a, b) => collator(a.roomName, b.roomName))) {
    for (const t of [...room.tables].sort((a, b) => a.number - b.number)) {
      known.add(`${room.roomId}:${t.elementId}`);
      order.push({ room, elementId: t.elementId, title: kitchenTableTitle(t.number, rooms.length > 1 ? room.roomName : null, t.name) });
    }
  }

  const byTable = new Map<string, KitchenSeatRow[]>();
  const orphans: KitchenSeatRow[] = [];
  for (const s of seats) {
    const key = `${s.roomId}:${s.elementId}`;
    if (!known.has(key)) {
      orphans.push(s);
      continue;
    }
    byTable.set(key, [...(byTable.get(key) ?? []), s]);
  }

  const gTotals = {
    menus: new Map<string, number>(),
    /** Seats per menu id (the key the cross-check uses), with a display name. */
    byId: new Map<string, { name: string; count: number }>(),
    noMeal: 0,
    noChoice: 0,
    seats: 0,
    allergies: new Map<string, { text: string; count: number }>(),
    groups: new Map<number, KitchenMixedGroup>(),
  };

  function build(base: Pick<KitchenTable, "elementId" | "roomId" | "roomName" | "title">, rows: KitchenSeatRow[]): KitchenTable {
    const lines: KitchenSeatLine[] = [];
    const menus = new Map<string, number>();
    const allergies = new Map<string, { text: string; count: number }>();
    const groups = new Map<number, KitchenMixedGroup>();
    let noMeal = 0;
    let noChoice = 0;
    let seatCount = 0;
    for (const s of [...rows].sort((a, b) => a.seatNumber - b.seatNumber)) {
      seatCount++;
      gTotals.seats++;
      addAllergy(allergies, s.allergyNote);
      addAllergy(gTotals.allergies, s.allergyNote);
      // No menu (not answered, declined, or added by hand): only counted, never listed or told apart.
      if (s.status === "no_choice" || s.status === "manual") {
        noChoice++;
        gTotals.noChoice++;
        continue;
      }
      lines.push({ seatNumber: s.seatNumber, label: seatLabel({ ...s, status: s.status }), status: s.status });
      if (s.status === "menu") {
        const name = s.menuName?.trim() || KITCHEN_MENU_FALLBACK;
        tally(menus, name);
        tally(gTotals.menus, name);
        const id = s.menuTemplateId ?? `name:${name}`;
        gTotals.byId.set(id, { name, count: (gTotals.byId.get(id)?.count ?? 0) + 1 });
      } else if (s.status === "no_meal") {
        noMeal++;
        gTotals.noMeal++;
      } else if (s.status === "mixed" && s.partyGroup != null) {
        const size = (s.partyMenus ?? []).reduce((n, m) => n + m.count, 0);
        const g = groups.get(s.partyGroup) ?? { group: s.partyGroup, size, text: partyText(s.partyMenus ?? []), seatsHere: 0 };
        g.seatsHere = (g.seatsHere ?? 0) + 1;
        groups.set(s.partyGroup, g);
        if (!gTotals.groups.has(s.partyGroup)) gTotals.groups.set(s.partyGroup, { group: s.partyGroup, size, text: g.text });
      }
    }
    return {
      ...base,
      seatCount,
      seats: lines,
      menus: sorted(menus),
      noMeal,
      noChoice,
      mixedGroups: [...groups.values()].sort((a, b) => a.group - b.group),
      allergies: allergyLines(allergies),
    };
  }

  const tables: KitchenTable[] = [];
  let emptyTables = 0;
  for (const t of order) {
    const rows = byTable.get(`${t.room.roomId}:${t.elementId}`) ?? [];
    if (rows.length === 0) {
      emptyTables++;
      continue;
    }
    tables.push(build({ elementId: t.elementId, roomId: t.room.roomId, roomName: t.room.roomName, title: t.title }, rows));
  }
  if (orphans.length > 0) {
    tables.push(build({ elementId: "unknown", roomId: "unknown", roomName: "", title: "Непозната маса" }, orphans));
  }

  const totalsMenus = sorted(gTotals.menus);
  const mixedGroups = [...gTotals.groups.values()].sort((a, b) => a.group - b.group);
  const mismatch = sent ? compareWithSent(gTotals.byId, seats, gTotals.noMeal, sent) : [];
  const allergies = allergyRows.map((a) => ({ text: a.text, count: a.total })).sort((a, b) => collator(a.text, b.text));
  const unseatedAllergies = allergyRows.filter((a) => a.unseated > 0).map((a) => ({ text: a.text, count: a.unseated })).sort((a, b) => collator(a.text, b.text));

  return {
    tables,
    emptyTables,
    isEmpty: tables.length === 0,
    totals: {
      seats: gTotals.seats,
      menus: totalsMenus,
      noMeal: gTotals.noMeal,
      noChoice: gTotals.noChoice,
      mixedGroups,
      allergies,
      unseatedAllergies,
    },
    mismatch,
    hasSent: sent !== null,
    sentHeadcount: sent?.headcount ?? null,
    seatingNotice: tables.length === 0 ? null : seatingNoticeText(gTotals.seats, sent?.headcount ?? null),
    sentEstimated: sent?.estimated ?? 0,
  };
}

/**
 * Seat totals per menu id against the REAL counts of the latest sending (the
 * estimate is stated apart). A mixed party contributes its own per-menu counts
 * once, and only when all of its people have a seat — otherwise the seats and
 * the party would be counted differently. Renamed menus still match (by id).
 */
function compareWithSent(
  seatMenus: ReadonlyMap<string, { name: string; count: number }>,
  seats: readonly KitchenSeatRow[],
  seatNoMeal: number,
  sent: KitchenSent,
): KitchenMismatchLine[] {
  const have = new Map<string, { name: string; count: number }>([...seatMenus].map(([k, v]) => [k, { ...v }]));
  const partySeats = new Map<number, { seats: number; menus: readonly KitchenPartyMenu[] }>();
  for (const s of seats) {
    if (s.status !== "mixed" || s.partyGroup == null) continue;
    const g = partySeats.get(s.partyGroup) ?? { seats: 0, menus: s.partyMenus ?? [] };
    g.seats++;
    partySeats.set(s.partyGroup, g);
  }
  let mixedNoMeal = 0;
  for (const g of partySeats.values()) {
    const size = g.menus.reduce((n, m) => n + m.count, 0);
    if (g.seats < size) continue;
    for (const m of g.menus) {
      if (m.noMeal) mixedNoMeal += m.count;
      else if (m.menuTemplateId) {
        const prev = have.get(m.menuTemplateId);
        have.set(m.menuTemplateId, { name: prev?.name ?? (m.menuName?.trim() || KITCHEN_MENU_FALLBACK), count: (prev?.count ?? 0) + m.count });
      }
    }
  }
  const want = new Map(sent.menus.map((m) => [m.id, m]));
  const ids = new Set([...have.keys(), ...want.keys()]);
  const out: KitchenMismatchLine[] = [];
  for (const id of ids) {
    const a = have.get(id)?.count ?? 0;
    const b = want.get(id)?.count ?? 0;
    if (a === b) continue;
    out.push({ menuId: id.startsWith("name:") ? null : id, name: want.get(id)?.name ?? have.get(id)?.name ?? KITCHEN_MENU_FALLBACK, seats: a, sent: b });
  }
  out.sort((x, y) => collator(x.name, y.name));
  const noMealSeats = seatNoMeal + mixedNoMeal;
  if (noMealSeats !== sent.noMeal) out.push({ menuId: null, name: NO_MEAL_LABEL, seats: noMealSeats, sent: sent.noMeal });
  return out;
}

/** The one-line note shown over the tables when seats and the sending disagree. */
export function mismatchText(lines: readonly KitchenMismatchLine[], estimated = 0): string {
  const base = `Бројките по столче не се совпаѓаат со последно испратените: ${lines.map((l) => `${l.name} - столчиња ${l.seats}, испратено ${l.sent}`).join("; ")}.`;
  return estimated > 0 ? `${base} Споредбата е со реалните испратени бројки, без проценката (${estimated} лица).` : base;
}

/**
 * Seats taken (every seat row) against the headcount of the latest sending.
 * Fewer: the seating is not finished; more: more people seated than sent.
 * Null when equal or when there is no sending to compare with.
 */
export function seatingNoticeText(seated: number, headcount: number | null): string | null {
  if (headcount === null || seated === headcount) return null;
  if (seated < headcount) return `Распоредот не е завршен: седнати се ${seated} од ${headcount} лица.`;
  return `Седнати се повеќе лица (${seated}) отколку испратените (${headcount}).`;
}

/** One allergy with where its reports sit: per table, and those without a seat. */
export type KitchenAllergyPlaces = { text: string; total: number; places: { title: string; count: number }[]; unseated: number };

// A guest writes an allergy once for the whole invitation, so the number is
// never a number of meals: say so wherever it is shown.
export const ALLERGY_COUNT_HINT = "Бројката е колку покани ја пријавиле алергијата, не колку оброци.";
export const NO_ALLERGIES_MESSAGE = "Нема пријавени алергии.";
/** The label of the couple's own free text, sent with the numbers (it is as old as that sending). */
export const COUPLE_ALLERGY_NOTE = "Забелешка од парот (со испратените бројки)";

const allergyKey = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase("mk");

/** Every allergy of the event once, with the tables it goes to. */
export function allergyPlaces(view: Pick<KitchenTablesView, "tables" | "totals">): KitchenAllergyPlaces[] {
  return view.totals.allergies.map((a) => {
    const key = allergyKey(a.text);
    return {
      text: a.text,
      total: a.count,
      places: view.tables.flatMap((t) => t.allergies.filter((x) => allergyKey(x.text) === key).map((x) => ({ title: t.title, count: x.count }))),
      unseated: view.totals.unseatedAllergies.find((x) => allergyKey(x.text) === key)?.count ?? 0,
    };
  });
}

/** "без глутен — 3 пријави" */
export function allergyHeadText(a: KitchenAllergyPlaces): string {
  return `${a.text} - ${a.total} ${a.total === 1 ? "пријава" : "пријави"}`;
}

/** "Маса 1: 2 · Маса 4: 1 · без распоредено место: 1" */
export function allergyPlacesText(a: KitchenAllergyPlaces): string {
  const parts = a.places.map((p) => `${p.title}: ${p.count}`);
  if (a.unseated > 0) parts.push(`без распоредено место: ${a.unseated}`);
  // An invitation sitting at two tables is listed at both, so the tables add up to more than the total.
  const listed = a.places.reduce((n, p) => n + p.count, a.unseated);
  const shared = listed > a.total ? " (иста покана седи на повеќе маси)" : "";
  return parts.join(" · ") + shared;
}
