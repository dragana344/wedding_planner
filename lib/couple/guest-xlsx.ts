// A minimal .xlsx writer for the guest list export (pack D). An .xlsx is a
// ZIP of XML parts; this writes the smallest valid workbook (one sheet,
// inline strings, a bold header row) with a stored (uncompressed) ZIP, so no
// spreadsheet dependency is needed. Pure and synchronous: unit-tested by
// reading the archive back.
import { crc32 } from "zlib";
import type { Guest } from "@/lib/couple/guests";
import { ATTENDANCE_LABELS, SIDE_LABELS, STATUS_LABELS } from "@/lib/couple/guest-labels";
import { menuSummary } from "@/lib/couple/guest-print";
import { isManualGuest, seatSummary, type GuestSeatMap } from "@/lib/couple/guest-filters";

export type XlsxCell = string | number | null;

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// ---------------------------------------------------------------------------
// ZIP (stored)

const encoder = new TextEncoder();

/** A ZIP of the entries, stored uncompressed (no ZIP64: a guest list is far under 4 GB). */
export function buildStoredZip(entries: readonly { name: string; data: Uint8Array }[], modified: Date = new Date()): Uint8Array {
  const time = (modified.getHours() << 11) | (modified.getMinutes() << 5) | Math.floor(modified.getSeconds() / 2);
  const date = (Math.max(modified.getFullYear(), 1980) - 1980) * 512 + (modified.getMonth() + 1) * 32 + modified.getDate();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data) >>> 0;
    const size = entry.data.length;

    const local = new Uint8Array(30 + name.length + size);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(entry.data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const directorySize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + directorySize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Workbook

/** XML 1.0 forbids most control characters; drop them, then escape the markup. */
function xmlText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Column letters for a 0-based index: 0 -> A, 26 -> AA. */
export function columnName(index: number): string {
  let n = index;
  let name = "";
  do {
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return name;
}

function cellXml(value: XlsxCell, ref: string, style: number): string {
  if (value === null || value === "") return style ? `<c r="${ref}" s="${style}"/>` : "";
  const s = style ? ` s="${style}"` : "";
  if (typeof value === "number" && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
  // Inline strings are plain text, never a formula, so typed text like "=1+1" stays text.
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlText(String(value))}</t></is></c>`;
}

function sheetXml(header: readonly string[], rows: readonly (readonly XlsxCell[])[]): string {
  const widths = header.map((h, c) => {
    const longest = Math.max(h.length, ...rows.map((r) => String(r[c] ?? "").length));
    return Math.min(60, Math.max(10, longest + 2));
  });
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  const headRow = `<row r="1">${header.map((h, c) => cellXml(h, `${columnName(c)}1`, 1)).join("")}</row>`;
  const body = rows
    .map((row, r) => `<row r="${r + 2}">${row.map((v, c) => cellXml(v, `${columnName(c)}${r + 2}`, 0)).join("")}</row>`)
    .join("");
  const last = `${columnName(Math.max(header.length - 1, 0))}${rows.length + 1}`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="A1:${last}"/>` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    `<cols>${cols}</cols><sheetData>${headRow}${body}</sheetData></worksheet>`
  );
}

const STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Sheet names: at most 31 characters and none of \ / ? * [ ] : */
function sheetName(name: string): string {
  return xmlText(name.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Гости");
}

/** A one-sheet .xlsx with a bold, frozen header row. */
export function buildXlsx(header: readonly string[], rows: readonly (readonly XlsxCell[])[], name = "Гости"): Uint8Array {
  const part = (path: string, xml: string) => ({ name: path, data: encoder.encode(xml) });
  return buildStoredZip([
    part(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    ),
    part(
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    part(
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets><sheet name="${sheetName(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    part(
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    part("xl/styles.xml", STYLES_XML),
    part("xl/worksheets/sheet1.xml", sheetXml(header, rows)),
  ]);
}

// ---------------------------------------------------------------------------
// The guest list as a sheet

export const GUEST_XLSX_HEADER = [
  "Име и презиме",
  "Телефон",
  "Email",
  "Страна",
  "Група",
  "Лица",
  "Деца",
  "Статус",
  "Присуство",
  "Маса",
  "Седиште",
  "Мени",
  "Алергии",
  "Коментар",
  "Рачно додаден",
  "Покана испратена",
];

/**
 * The guests as sheet rows (never the invite token). `menus` are the event's
 * menus (the menu column is the same summary the print page shows).
 */
export function guestRows(guests: readonly Guest[], seatMap: GuestSeatMap, menus: readonly { id: string; name: string }[]): XlsxCell[][] {
  return guests.map((g) => {
    const seat = seatSummary(seatMap[g.id]);
    return [
      g.full_name,
      g.phone,
      g.email,
      g.side ? SIDE_LABELS[g.side] : null,
      g.group_name ?? null,
      g.party_size,
      g.children_count,
      STATUS_LABELS[g.rsvp_status] ?? g.rsvp_status,
      ATTENDANCE_LABELS[g.attendance ?? "all_day"],
      seat.table || null,
      seat.seat || null,
      menuSummary(g, menus) || null,
      g.allergies,
      g.rsvp_comment,
      isManualGuest(g) ? "Да" : "Не",
      g.invitation_sent_at ? "Да" : "Не",
    ];
  });
}

export function guestsToXlsx(guests: readonly Guest[], seatMap: GuestSeatMap, menus: readonly { id: string; name: string }[]): Uint8Array {
  return buildXlsx(GUEST_XLSX_HEADER, guestRows(guests, seatMap, menus));
}
