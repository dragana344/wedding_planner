// @vitest-environment node
import { describe, it, expect } from "vitest";
import { crc32, inflateRawSync } from "zlib";
import { buildStoredZip, buildXlsx, columnName, guestRows, guestsToXlsx, GUEST_XLSX_HEADER } from "@/lib/couple/guest-xlsx";
import type { Guest } from "@/lib/couple/guests";

/** Reads a ZIP back through its central directory, checking every entry's CRC. */
function readZip(bytes: Uint8Array): Record<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const localAt = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(localAt, true)).toBe(0x04034b50);
    const start = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
    let data = bytes.subarray(start, start + size);
    if (method === 8) data = inflateRawSync(data);
    expect(crc32(data) >>> 0).toBe(crc);
    out[name] = new TextDecoder().decode(data);
    at += 46 + nameLength;
  }
  return out;
}

const base: Guest = {
  id: "g1",
  event_id: "e1",
  full_name: "Ана Петровска",
  phone: "070 111 222",
  party_size: 3,
  rsvp_status: "confirmed",
  notes: null,
  side: "bride",
  invite_token: "secret-token-not-exported-xx",
  email: "ana@example.mk",
  children_count: 1,
  menu_counts: { "m-classic": 2, "m-posno": 1 },
  allergies: "ореви",
  rsvp_comment: null,
  invitation_sent_at: "2027-01-01T10:00:00Z",
  invitation_channel: "viber",
  added_manually: true,
};
const menus = [
  { id: "m-classic", name: "Класично" },
  { id: "m-posno", name: "Посно" },
];

describe("buildStoredZip", () => {
  it("round-trips entries with valid CRCs and UTF-8 names", () => {
    const zip = buildStoredZip([
      { name: "a.txt", data: new TextEncoder().encode("здраво") },
      { name: "дир/б.txt", data: new Uint8Array(0) },
    ]);
    expect(readZip(zip)).toEqual({ "a.txt": "здраво", "дир/б.txt": "" });
  });
});

describe("buildXlsx", () => {
  it("writes the parts of a valid workbook with a header row and typed cells", () => {
    const parts = readZip(buildXlsx(["Име", "Лица"], [["Ана", 3], ["Марко", null]]));
    expect(Object.keys(parts).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    const sheet = parts["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Име</t></is></c>');
    expect(sheet).toContain('<c r="B2"><v>3</v></c>');
    expect(sheet).toContain('<dimension ref="A1:B3"/>');
    expect(parts["xl/workbook.xml"]).toContain('<sheet name="Гости"');
  });

  it("escapes markup, drops illegal control characters and keeps formulas as plain text", () => {
    const sheet = readZip(buildXlsx(["A"], [['<b>"&"</b> =1+1\u0000\u0007']]))["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain("&lt;b&gt;&quot;&amp;&quot;&lt;/b&gt; =1+1</t>");
    expect(sheet).not.toContain("<f>");
    expect(sheet).not.toContain("\u0000");
  });

  it("names columns past Z", () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  });

  it("makes a safe sheet name", () => {
    const parts = readZip(buildXlsx(["A"], [], "Гости: [а]/б?*\\" + "x".repeat(40)));
    const name = /<sheet name="([^"]*)"/.exec(parts["xl/workbook.xml"])![1];
    expect(name.length).toBeLessThanOrEqual(31);
    expect(name).not.toMatch(/[\\/?*[\]:]/);
  });
});

describe("guest rows", () => {
  it("has table, seat, status, side, menu and manual yes/no — and never the invite token", () => {
    const row = guestRows([base, { ...base, id: "g2", full_name: "Марко", added_manually: false, rsvp_status: "declined", side: "groom" }], { g1: [{ table: "Маса 4", seat: 2 }] }, menus);
    const col = (name: string) => GUEST_XLSX_HEADER.indexOf(name);
    expect(row[0][col("Име и презиме")]).toBe("Ана Петровска");
    expect(row[0][col("Маса")]).toBe("Маса 4");
    expect(row[0][col("Седиште")]).toBe("2");
    expect(row[0][col("Статус")]).toBe("Потврден");
    expect(row[0][col("Присуство")]).toBe("Целодневен");
    expect(row[0][col("Страна")]).toBe("Невеста");
    expect(row[0][col("Мени")]).toBe("Класично 2, Посно 1");
    expect(row[0][col("Рачно додаден")]).toBe("Да");
    expect(row[1][col("Рачно додаден")]).toBe("Не");
    expect(row[1][col("Маса")]).toBeNull();
    expect(JSON.stringify(row)).not.toContain("secret-token");
  });

  it("builds a workbook that reads back with the guests in it", () => {
    const sheet = readZip(guestsToXlsx([base], {}, menus))["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain("Ана Петровска");
    expect(sheet).toContain("Рачно додаден");
    expect(sheet).not.toContain("secret-token");
  });
});

describe("Присуство in the sheet (D4)", () => {
  it("has the column, with 'Само ресторан' for restaurant_only guests", () => {
    const col = GUEST_XLSX_HEADER.indexOf("Присуство");
    expect(col).toBeGreaterThan(-1);
    const guest = { id: "g1", event_id: "e", full_name: "А", phone: null, party_size: 1, rsvp_status: "pending", notes: null, side: null, invite_token: "t", email: null, children_count: 0, menu_counts: {}, allergies: null, rsvp_comment: null, invitation_sent_at: null, invitation_channel: null } as const;
    const rows = guestRows([{ ...guest, attendance: "restaurant_only" }, { ...guest, id: "g2" }], {}, []);
    expect(rows.map((r) => r[col])).toEqual(["Само ресторан", "Целодневен"]);
  });
});

describe("group and shared side (xlsx)", () => {
  it("has Група right after Страна, and rows carry the group and the Заедничка label", () => {
    const side = GUEST_XLSX_HEADER.indexOf("Страна");
    expect(GUEST_XLSX_HEADER[side + 1]).toBe("Група");
    const rows = guestRows([{ ...base, side: "shared", group_name: "Колеги" }, { ...base, id: "g2" }], {}, menus);
    expect(rows[0][side]).toBe("Заедничка");
    expect(rows[0][side + 1]).toBe("Колеги");
    expect(rows[1][side + 1]).toBeNull();
  });

  it("the stored workbook contains the Cyrillic label bytes", () => {
    const bytes = guestsToXlsx([{ ...base, side: "shared", group_name: "Колеги" }], {}, menus);
    const text = Buffer.from(bytes).toString("utf8");
    expect(text).toContain("Заедничка");
    expect(text).toContain("Колеги");
    expect(text).toContain("Група");
  });
});
