import { describe, it, expect } from "vitest";
import { guestCsvColumns, guestsToCsv, parseGuestCsv, GUEST_IMPORT_MAX_ROWS, UNCLOSED_QUOTE_ERROR } from "@/lib/couple/guest-csv";
import type { Guest } from "@/lib/couple/guests";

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
  rsvp_comment: "Доаѓаме, \"со радост\"",
  invitation_sent_at: "2027-01-15T10:00:00.000Z",
  invitation_channel: "viber",
};

const menus = [
  { id: "m-classic", name: "Класично" },
  { id: "m-posno", name: "Посно" },
];

describe("guestsToCsv (A20)", () => {
  it("writes a BOM, Macedonian headers and one line per guest, quoting where needed", () => {
    const csv = guestsToCsv([base], menus);
    expect(csv.startsWith("﻿")).toBe(true);
    const [header, line] = csv.slice(1).split("\r\n");
    expect(header).toBe("Име и презиме;Телефон;Email;Страна;Група;Лица;Деца;Деца без оброк;Статус;Присуство;Класично;Посно;Алергии;Коментар;Покана испратена;Доаѓаат со");
    expect(line).toBe('Ана Петровска;070 111 222;ana@example.mk;Невеста;;3;1;0;Потврден;Целодневен;2;1;ореви;"Доаѓаме, ""со радост""";Да (viber);');
  });

  it("0179: lists the names of the people coming with the guest in the last column", () => {
    const line = guestsToCsv([{ ...base, household_names: ["Марко Петровски", "Ива"] }], menus).split("\r\n")[1];
    expect(line.endsWith(';Да (viber);"Марко Петровски, Ива"')).toBe(true);
  });

  it("has a column per menu, blank for zero, and the party size under a single menu", () => {
    const zero = { ...base, menu_counts: { "m-classic": 3 } };
    expect(guestsToCsv([zero], menus).split("\r\n")[1]).toContain(";Потврден;Целодневен;3;;ореви");
    const single = guestsToCsv([base], [{ id: "m-classic", name: "Класично" }]).split("\r\n");
    expect(single[0]).toContain("Статус;Присуство;Класично;Алергии");
    expect(single[1]).toContain(";Потврден;Целодневен;3;ореви");
    const declined = guestsToCsv([{ ...base, rsvp_status: "declined" }], [{ id: "m-classic", name: "Класично" }]).split("\r\n")[1];
    expect(declined).toContain(";Одбиен;Целодневен;;ореви");
  });

  it("never exports the personal invite token", () => {
    expect(guestsToCsv([base])).not.toContain(base.invite_token);
  });

  it("defuses spreadsheet formulas in guest-typed text", () => {
    const csv = guestsToCsv([{ ...base, full_name: "=HYPERLINK(\"x\")", rsvp_comment: "+1", allergies: "@a", phone: "-5" }]);
    const line = csv.split("\r\n")[1];
    expect(line).toContain(`"'=HYPERLINK(""x"")"`);
    expect(line).toContain("'+1");
    expect(line).toContain("'@a");
    expect(line).toContain("'-5");
  });

  it("leaves blanks for missing values and marks unsent invitations", () => {
    const line = guestsToCsv([
      { ...base, phone: null, email: null, side: null, menu_counts: {}, allergies: null, rsvp_comment: null, invitation_sent_at: null, invitation_channel: null, rsvp_status: "later" },
    ]).split("\r\n")[1];
    expect(line).toBe("Ана Петровска;;;;;3;1;0;Ќе одговори подоцна;Целодневен;;;Не;");
  });

  it("0181: a kept choice of a guest who is not coming is left out; a single menu counts the party but the children without a meal", () => {
    const declined = guestsToCsv([{ ...base, rsvp_status: "declined" }], menus).split("\r\n")[1];
    expect(declined).toBe('Ана Петровска;070 111 222;ana@example.mk;Невеста;;3;1;0;Одбиен;Целодневен;;;ореви;"Доаѓаме, ""со радост""";Да (viber);');
    const single = guestsToCsv([{ ...base, menu_counts: {}, no_meal_count: 1 }], [menus[0]]).split("\r\n")[1];
    expect(single).toBe('Ана Петровска;070 111 222;ana@example.mk;Невеста;;3;1;1;Потврден;Целодневен;2;ореви;"Доаѓаме, ""со радост""";Да (viber);');
  });
});

describe("parseGuestCsv (A20)", () => {
  it("reads Macedonian headers, any column order, a BOM and CRLF", () => {
    const text = "﻿Телефон,Име и презиме,Лица,Страна,Email\r\n070 111,Ана,2,невеста,ana@example.mk\r\n,Марко,,Младоженец,\r\n";
    expect(parseGuestCsv(text)).toEqual({
      rows: [
        { full_name: "Ана", phone: "070 111", email: "ana@example.mk", side: "bride", party_size: 2 },
        { full_name: "Марко", phone: null, email: null, side: "groom", party_size: 1 },
      ],
      errors: [],
    });
  });

  it("accepts English headers, semicolons and quoted fields", () => {
    const text = 'name;phone;side;party_size\n"Петровски, Петар";"071 222";bride;4\n';
    expect(parseGuestCsv(text).rows).toEqual([{ full_name: "Петровски, Петар", phone: "071 222", email: null, side: "bride", party_size: 4 }]);
  });

  it("reads back its own export", () => {
    const { rows, errors } = parseGuestCsv(guestsToCsv([base, { ...base, full_name: "=cmd", side: "groom" }]));
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { full_name: "Ана Петровска", phone: "070 111 222", email: "ana@example.mk", side: "bride", party_size: 3, children_count: 1 },
      { full_name: "=cmd", phone: "070 111 222", email: "ana@example.mk", side: "groom", party_size: 3, children_count: 1 },
    ]);
  });

  it("0181: reads children, never more than the party", () => {
    const { rows, errors } = parseGuestCsv("Име и презиме;Лица;Деца\nАна;3;1\nМарко;2;3\nИва;2;x\n");
    expect(rows).toEqual([{ full_name: "Ана", phone: null, email: null, side: null, party_size: 3, children_count: 1 }]);
    expect(errors).toEqual([
      { line: 3, message: "Децата не можат да бидат повеќе од бројот на лица." },
      { line: 4, message: "Бројот на деца мора да е цел број." },
    ]);
  });

  it("reports bad lines by number and keeps the good ones", () => {
    const text = "Име и презиме,Лица,Email,Страна\nАна,2,,\n,1,,\nМарко,0,,\nЈана,1,не-е-email,\nИва,1,,чудна\n";
    const { rows, errors } = parseGuestCsv(text);
    expect(rows.map((r) => r.full_name)).toEqual(["Ана"]);
    expect(errors).toEqual([
      { line: 3, message: "Недостасува име." },
      { line: 4, message: "Бројот на лица мора да е од 1 до 100." },
      { line: 5, message: "Неважечки email." },
      { line: 6, message: "Страната мора да е „невеста, младоженец или заедничка“." },
    ]);
  });

  it("T1.2: refuses an unclosed quote with its line, instead of reading the rest as one guest", () => {
    expect(parseGuestCsv('Име и презиме;Телефон\nАна;070\n"Марко;071\nИва;072\n')).toEqual({ rows: [], errors: [{ line: 3, message: UNCLOSED_QUOTE_ERROR }] });
    // A later quote would close it in the middle of someone else's cell.
    expect(parseGuestCsv('Име и презиме;Телефон\n"Марко;071\n"Ива";072\n').errors).toEqual([{ line: 2, message: UNCLOSED_QUOTE_ERROR }]);
  });

  it("T1.2: a properly quoted cell may span lines, and the lines after it keep their own numbers", () => {
    const { rows, errors } = parseGuestCsv('Име и презиме;Лица\r\n"Ана\r\nПетровска" ;2\r\n;1\r\nИва;""\r\n');
    expect(rows.map((r) => [r.full_name, r.party_size])).toEqual([["Ана\r\nПетровска", 2], ["Ива", 1]]);
    expect(errors).toEqual([{ line: 4, message: "Недостасува име." }]);
  });

  it("T1.2: names the columns it reads and the ones it leaves out", () => {
    expect(guestCsvColumns("﻿Име;Телефон;Адреса;phone;\nАна;070;x;;\n")).toEqual({ recognised: ["Име", "Телефон"], ignored: ["Адреса", "phone"] });
  });

  it("needs a name column and caps the number of rows", () => {
    expect(parseGuestCsv("Телефон\n070\n")).toEqual({ rows: [], errors: [{ line: 1, message: "Недостасува колона „Име и презиме“." }] });
    const many = "Име и презиме\n" + Array.from({ length: GUEST_IMPORT_MAX_ROWS + 1 }, (_, i) => `Гостин ${i}`).join("\n");
    expect(parseGuestCsv(many).errors).toEqual([{ line: 1, message: `Најмногу ${GUEST_IMPORT_MAX_ROWS} гости во една датотека.` }]);
  });

  it("skips blank lines", () => {
    expect(parseGuestCsv("Име и презиме\n\nАна\n   \n").rows).toHaveLength(1);
  });
});

describe("Присуство in the CSV (D4)", () => {
  it("exports the label of each guest's attendance", () => {
    const lines = guestsToCsv([{ ...base, attendance: "restaurant_only" }, { ...base, full_name: "Втор", attendance: "all_day" }, { ...base, full_name: "Трет" }], menus).split("\r\n");
    expect(lines[1]).toContain(";Потврден;Само ресторан;");
    expect(lines[2]).toContain(";Потврден;Целодневен;");
    expect(lines[3]).toContain(";Потврден;Целодневен;");
  });

  it("round trip: export then import gives the same attendance", () => {
    const guests = [{ ...base, full_name: "Рест", attendance: "restaurant_only" as const }, { ...base, full_name: "Цел", attendance: "all_day" as const }];
    const { rows, errors, warnings } = parseGuestCsv(guestsToCsv(guests, menus));
    expect(errors).toEqual([]);
    expect(warnings).toBeUndefined();
    expect(rows.map((r) => [r.full_name, r.attendance ?? "all_day"])).toEqual([["Рест", "restaurant_only"], ["Цел", "all_day"]]);
  });

  it("reads Присуство / Attendance, treats empty and Целодневен as all_day, and warns about an unknown value without failing", () => {
    const { rows, errors, warnings } = parseGuestCsv("Име и презиме;Присуство\nА;Само ресторан\nБ;\nВ;Целодневен\nГ;Вечера\n");
    expect(errors).toEqual([]);
    expect(rows.map((r) => r.attendance)).toEqual(["restaurant_only", undefined, undefined, undefined]);
    expect(warnings).toEqual([{ line: 5, message: expect.stringContaining("Вечера") }]);
    expect(parseGuestCsv("Name;Attendance\nA;restaurant_only\n").rows[0].attendance).toBe("restaurant_only");
  });
});

describe("group and shared side (CSV)", () => {
  it("exports the Група column and the Заедничка side, with the formula guard", () => {
    const [header, line, guarded] = guestsToCsv([
      { ...base, side: "shared", group_name: "Колеги од работа" },
      { ...base, id: "g2", group_name: "=1+1" },
    ])
      .slice(1)
      .split("\r\n");
    expect(header.split(";").slice(3, 6)).toEqual(["Страна", "Група", "Лица"]);
    expect(line).toContain(";Заедничка;Колеги од работа;3;");
    expect(guarded).toContain(";Невеста;'=1+1;3;");
  });

  it("imports the shared side (every accepted spelling) and a normalised group", () => {
    const text = "Име и презиме;Страна;Група\nА;заедничка;  Фамилија   Петровски \nБ;Заедничко;\nВ;заедничка страна;Семејство Б\nГ;shared;x\nД;both;y\n";
    const { rows, errors } = parseGuestCsv(text);
    expect(errors).toEqual([]);
    expect(rows.map((r) => r.side)).toEqual(["shared", "shared", "shared", "shared", "shared"]);
    expect(rows[0].group_name).toBe("Фамилија Петровски");
    expect(rows[1]).not.toHaveProperty("group_name");
  });

  it("accepts the aliases семејство, group and family", () => {
    for (const h of ["Група", "семејство", "group", "family"]) {
      expect(parseGuestCsv(`name,${h}\nАна,Роднини\n`).rows[0].group_name).toBe("Роднини");
    }
  });

  it("truncates a group over 60 characters with a warning, and reads back its own export", () => {
    const long = "а".repeat(61);
    const { rows, errors, warnings } = parseGuestCsv(`name,group\nАна,${long}\n`);
    expect(errors).toEqual([]);
    expect(rows[0].group_name).toBe("а".repeat(60));
    expect(warnings).toHaveLength(1);
    expect(warnings![0].line).toBe(2);
    const back = parseGuestCsv(guestsToCsv([{ ...base, side: "shared", group_name: "Роднини" }]));
    expect(back.rows[0]).toMatchObject({ side: "shared", group_name: "Роднини" });
  });
});
