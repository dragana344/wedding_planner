// Guest list CSV export and import (A20). Pure, so it is unit-tested without a
// database and runs on either side.
import type { Guest, GuestAttendance, GuestSide } from "@/lib/couple/guests";
import { ATTENDANCE_LABELS, SIDE_LABELS, STATUS_LABELS } from "@/lib/couple/guest-labels";
import { guestMenuMeals } from "@/lib/couple/guest-menus";
import { CHILDREN_OVER_PARTY_ERROR } from "@/lib/couple/rsvp-answer-view";

export const GUEST_IMPORT_MAX_ROWS = 1000;
// The database's own limit (0033); guests have no smaller cap (group B decision 3).
const PARTY_SIZE_MAX = 100;

export interface GuestImportRow {
  full_name: string;
  phone: string | null;
  email: string | null;
  side: GuestSide | null;
  party_size: number;
  /** 0181: optional "Деца" column (an exported list carries it); never more than the party. */
  children_count?: number;
  /** 0211: optional "Присуство" column; left out = 'all_day'. */
  attendance?: GuestAttendance;
  /** Free-text group / family name (≤60, spaces collapsed); left out = none. */
  group_name?: string | null;
}

export interface GuestImportError {
  /** 1-based line in the file (the header is line 1). */
  line: number;
  message: string;
}

// ---------------------------------------------------------------------------
// Export

const HEADER_BEFORE_MENUS = ["Име и презиме", "Телефон", "Email", "Страна", "Група", "Лица", "Деца", "Деца без оброк", "Статус", "Присуство"];
const HEADER_AFTER_MENUS = ["Алергии", "Коментар", "Покана испратена", "Доаѓаат со"];

/** A spreadsheet runs a cell starting with one of these as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  // Guests type some of these fields themselves (CSV/formula injection).
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[";,\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * CSV for Excel/Sheets: UTF-8 with BOM (Cyrillic), CRLF, ";" between columns
 * (what Excel expects with a Macedonian locale). Never includes the
 * invite token. One column per event menu (header = its name) holds how many
 * of a confirmed guest's party eat it, blank for none; with a single menu a
 * confirmed guest's whole party eats it, but the children without a meal
 * (0181, a column of their own). A choice kept from before a "no" is left out.
 */
export function guestsToCsv(guests: readonly Guest[], menus: readonly { id: string; name: string }[] = []): string {
  const menuIds = menus.map((m) => m.id);
  const menuCount = (g: Guest, id: string): number | null => {
    const count = guestMenuMeals(g, id, menuIds);
    return count > 0 ? count : null;
  };
  const lines = guests.map((g) =>
    [
      g.full_name,
      g.phone,
      g.email,
      g.side ? SIDE_LABELS[g.side] : null,
      g.group_name ?? null,
      g.party_size,
      g.children_count,
      g.no_meal_count ?? 0,
      STATUS_LABELS[g.rsvp_status] ?? g.rsvp_status,
      ATTENDANCE_LABELS[g.attendance ?? "all_day"],
      ...menus.map((m) => menuCount(g, m.id)),
      g.allergies,
      g.rsvp_comment,
      g.invitation_sent_at ? `Да${g.invitation_channel ? ` (${g.invitation_channel})` : ""}` : "Не",
      // 0179: names of the people coming with the guest.
      (g.household_names ?? []).join(", ") || null,
    ]
      .map(cell)
      .join(";"),
  );
  return "﻿" + [[...HEADER_BEFORE_MENUS, ...menus.map((m) => m.name), ...HEADER_AFTER_MENUS].map(cell).join(";"), ...lines].join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------------------
// Import

interface CsvRecord {
  /** 1-based line of the file the record starts on (a quoted cell may span lines). */
  line: number;
  cells: string[];
}

/**
 * RFC 4180 records with the given delimiter (quotes may span lines).
 * `badQuoteLine` is the line of a quote that is never closed, or is closed in
 * the middle of a cell: everything after it would be read as one guest, so
 * the file is refused instead.
 */
function parseRecords(text: string, delimiter: string): { records: CsvRecord[]; badQuoteLine: number | null } {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let field = "";
  let quoted = false;
  /** A quoted cell has just been closed: only a space may stand before the next delimiter. */
  let closed = false;
  let line = 1;
  let startLine = 1;
  let quoteLine = 1;
  const endField = () => {
    cells.push(field);
    field = "";
    closed = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const newline = ch === "\n" || (ch === "\r" && text[i + 1] !== "\n");
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else {
        field += ch;
      }
      if (newline) line++;
    } else if (ch === '"' && field === "" && !closed) {
      quoted = true;
      quoteLine = line;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endField();
      records.push({ line: startLine, cells });
      cells = [];
      line++;
      startLine = line;
    } else if (closed) {
      if (ch.trim() !== "") return { records, badQuoteLine: quoteLine };
    } else {
      field += ch;
    }
  }
  if (quoted) return { records, badQuoteLine: quoteLine };
  if (field !== "" || closed || cells.length > 0) {
    endField();
    records.push({ line: startLine, cells });
  }
  return { records, badQuoteLine: null };
}

type Column = keyof GuestImportRow;

const HEADER_ALIASES: Record<string, Column> = {
  "име и презиме": "full_name",
  "име": "full_name",
  "гостин": "full_name",
  name: "full_name",
  "full name": "full_name",
  full_name: "full_name",
  "телефон": "phone",
  phone: "phone",
  email: "email",
  "е-пошта": "email",
  "емаил": "email",
  "страна": "side",
  side: "side",
  "група": "group_name",
  "семејство": "group_name",
  group: "group_name",
  family: "group_name",
  "лица": "party_size",
  "број на лица": "party_size",
  party_size: "party_size",
  "party size": "party_size",
  guests: "party_size",
  "деца": "children_count",
  children: "children_count",
  children_count: "children_count",
  "присуство": "attendance",
  attendance: "attendance",
};

const SIDE_VALUES: Record<string, GuestSide> = {
  "невеста": "bride",
  "невестата": "bride",
  "страна на невестата": "bride",
  bride: "bride",
  "младоженец": "groom",
  "младоженецот": "groom",
  "страна на младоженецот": "groom",
  groom: "groom",
  "заедничка": "shared",
  "заедничко": "shared",
  "заедничка страна": "shared",
  shared: "shared",
  both: "shared",
};

export const GROUP_NAME_MAX = 60;

/**
 * What the "Присуство" cell means: the export's own labels, plus the stored
 * values. Empty and "Целодневен" are 'all_day'; anything else is not understood.
 */
function parseAttendance(text: string): GuestAttendance | null {
  const value = text.trim().toLowerCase();
  if (value === "" || value === ATTENDANCE_LABELS.all_day.toLowerCase() || value === "all_day") return "all_day";
  if (value === ATTENDANCE_LABELS.restaurant_only.toLowerCase() || value === "restaurant_only") return "restaurant_only";
  return null;
}

/** Undo the export's formula guard ("'=x" -> "=x"); the database stores text only. */
function unguard(value: string): string {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}

export const UNCLOSED_QUOTE_ERROR = "Наводникот (\") во овој ред не е правилно затворен. Поправете го редот и увезете ја датотеката повторно.";

function columnOf(header: string): Column | undefined {
  return HEADER_ALIASES[header.trim().toLowerCase()];
}

function readCsv(input: string): ReturnType<typeof parseRecords> {
  const text = input.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [";", "\t", ","].reduce((best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best), ",");
  return parseRecords(text, delimiter);
}

/**
 * The file's column names, as written, split into the ones the import reads
 * and the ones it leaves out (unknown, or a second column for the same thing).
 */
export function guestCsvColumns(input: string): { recognised: string[]; ignored: string[] } {
  const recognised: string[] = [];
  const ignored: string[] = [];
  const seen = new Set<Column>();
  for (const raw of readCsv(input).records[0]?.cells ?? []) {
    const name = raw.trim();
    if (!name) continue;
    const column = columnOf(name);
    if (column && !seen.has(column)) {
      seen.add(column);
      recognised.push(name);
    } else {
      ignored.push(name);
    }
  }
  return { recognised, ignored };
}

/**
 * Guests from a CSV the couple uploads: name required; phone, email, side and
 * party size optional, in any order, with Macedonian or English headers and a
 * comma, semicolon or tab delimiter. Bad lines are reported, good ones kept.
 * Which columns were read and which were left out: `guestCsvColumns`.
 */
export function parseGuestCsv(input: string): { rows: GuestImportRow[]; errors: GuestImportError[]; warnings?: GuestImportError[] } {
  const { records, badQuoteLine } = readCsv(input);
  if (badQuoteLine !== null) return { rows: [], errors: [{ line: badQuoteLine, message: UNCLOSED_QUOTE_ERROR }] };
  const header = (records[0]?.cells ?? []).map(columnOf);

  if (!header.includes("full_name")) {
    return { rows: [], errors: [{ line: 1, message: "Недостасува колона „Име и презиме“." }] };
  }
  const body = records.slice(1);
  const nonBlank = body.filter((r) => r.cells.some((v) => v.trim() !== ""));
  if (nonBlank.length > GUEST_IMPORT_MAX_ROWS) {
    return { rows: [], errors: [{ line: 1, message: `Најмногу ${GUEST_IMPORT_MAX_ROWS} гости во една датотека.` }] };
  }

  const rows: GuestImportRow[] = [];
  const errors: GuestImportError[] = [];
  // Lines that were imported, but with something not understood (they do not stop the import).
  const warnings: GuestImportError[] = [];
  body.forEach(({ line, cells: record }) => {
    if (!record.some((v) => v.trim() !== "")) return;
    const get = (column: Column) => {
      const at = header.indexOf(column);
      return at === -1 ? "" : unguard((record[at] ?? "").trim());
    };

    const fullName = get("full_name");
    if (!fullName) return void errors.push({ line, message: "Недостасува име." });
    if (fullName.length > 300) return void errors.push({ line, message: "Името е предолго." });

    const sizeText = get("party_size");
    const partySize = sizeText === "" ? 1 : Number(sizeText);
    if (!Number.isInteger(partySize) || partySize < 1 || partySize > PARTY_SIZE_MAX) {
      return void errors.push({ line, message: `Бројот на лица мора да е од 1 до ${PARTY_SIZE_MAX}.` });
    }

    const childrenText = get("children_count");
    const children = childrenText === "" ? 0 : Number(childrenText);
    if (!Number.isInteger(children) || children < 0) return void errors.push({ line, message: "Бројот на деца мора да е цел број." });
    if (children > partySize) return void errors.push({ line, message: CHILDREN_OVER_PARTY_ERROR });

    const email = get("email");
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      return void errors.push({ line, message: "Неважечки email." });
    }

    const sideText = get("side").toLowerCase();
    const side = sideText ? SIDE_VALUES[sideText] : null;
    if (side === undefined) return void errors.push({ line, message: "Страната мора да е „невеста, младоженец или заедничка“." });

    const phone = get("phone");
    if (phone.length > 50) return void errors.push({ line, message: "Телефонот е предолг." });

    const attendance = parseAttendance(get("attendance"));
    if (attendance === null) warnings.push({ line, message: `Присуството „${get("attendance")}“ не е разбрано, па е внесено како „${ATTENDANCE_LABELS.all_day}“.` });

    const groupRaw = get("group_name").replace(/\s+/g, " ").trim();
    let groupName = groupRaw;
    if (groupRaw.length > GROUP_NAME_MAX) {
      groupName = groupRaw.slice(0, GROUP_NAME_MAX).trim();
      warnings.push({ line, message: `Групата е подолга од ${GROUP_NAME_MAX} знаци и е скратена.` });
    }

    rows.push({
      full_name: fullName,
      phone: phone || null,
      email: email || null,
      side,
      ...(groupName ? { group_name: groupName } : {}),
      party_size: partySize,
      ...(children > 0 ? { children_count: children } : {}),
      ...(attendance === "restaurant_only" ? { attendance } : {}),
    });
  });
  return { rows, errors, ...(warnings.length > 0 ? { warnings } : {}) };
}
