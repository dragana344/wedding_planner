// The couple's budget as a spreadsheet for the "Табели" download (group A
// task 7). The guest list reuses lib/couple/guest-csv.ts and the seating
// lib/seating/csv.ts; this follows the seating file's shape: `;` (the
// Macedonian Excel list separator), UTF-8 BOM so Cyrillic opens, CRLF rows.
import { dayText, type KeepsakeData } from "./types";

const HEADER = ["Категорија", "Ставка", "Планирано (ден)", "Платено (ден)", "Платил", "Датум на плаќање", "Белешка за плаќањето", "Белешка"];

function cell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  // A leading = + - @ (or a tab/CR before one) would run as a formula in a spreadsheet.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The venue's own line (when the venue entered a price or deposit), every
 * item, then the totals. An item takes one row per payment (0201; dates as
 * 12.06.2027, how Excel in Macedonia reads them): the planned amount and the
 * item's note stand on its first row only, so both money columns still add
 * up to the totals. An item nothing was paid for is one row with 0.
 */
export function budgetCsv(budget: KeepsakeData["budget"]): string {
  const rows: (string | number | null)[][] = [];
  if (budget.venue.estimated !== null || budget.venue.paid !== null) {
    rows.push(["Локал", "Локал", budget.venue.estimated, budget.venue.paid ?? 0, null, null, null, null]);
  }
  for (const item of budget.items) {
    if (item.payments.length === 0) {
      rows.push([item.category, item.name, item.estimated, item.paid, null, null, null, item.notes]);
      continue;
    }
    item.payments.forEach((p, i) => {
      rows.push([item.category, item.name, i === 0 ? item.estimated : null, p.amount, p.paidBy, dayText(p.paidOn), p.note, i === 0 ? item.notes : null]);
    });
  }
  rows.push(["Вкупно", null, budget.totalEstimated, budget.totalPaid, null, null, null, null]);
  return "﻿" + [HEADER, ...rows].map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
}
