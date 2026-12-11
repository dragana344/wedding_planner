import { describe, it, expect } from "vitest";
import { budgetCsv } from "@/lib/couple/keepsake/csv";
import { albumEntryName, attachmentDisposition, safeFileName, uniqueFileNames } from "@/lib/couple/keepsake/names";
import { dayText, guestMenuText, toKeepsakeBudget } from "@/lib/couple/keepsake/types";
import { keepsakeFixture } from "./keepsake-fixture";

// Group A task 7: the "Табели" spreadsheets and the download file names.

describe("budgetCsv", () => {
  it("is UTF-8 with BOM, `;`-separated, with the venue line, a row per payment and the totals", () => {
    const csv = budgetCsv(keepsakeFixture().budget);
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Категорија;Ставка;Планирано (ден);Платено (ден);Платил;Датум на плаќање;Белешка за плаќањето;Белешка");
    expect(lines[1]).toBe("Локал;Локал;300000;50000;;;;");
    // 0201: two payments, two rows — the planned amount and the item's note only on the first.
    expect(lines[2]).toBe("Фотографија;Фотограф Марија;40000;15000;Ана;01.03.2027;Капаро;Договор потпишан");
    expect(lines[3]).toBe("Фотографија;Фотограф Марија;;5000;Марко;20.05.2027;;");
    expect(lines[4]).toBe("Цвеќиња и декор;Букет;;3000;;;;");
    // Nothing paid yet: still one row.
    expect(lines[5]).toBe("Музика и забава;Бенд;;0;;;;");
    expect(lines[6]).toBe("Вкупно;;340000;73000;;;;");
    expect(lines[7]).toBe("");
  });

  it("0201: the money columns add up to the totals row", () => {
    const { budget } = keepsakeFixture();
    const rows = budgetCsv(budget).slice(1).trim().split("\r\n").slice(1).map((line) => line.split(";"));
    const total = rows.pop()!;
    const sum = (col: number) => rows.reduce((n, r) => n + Number(r[col] || 0), 0);
    expect([sum(2), sum(3)]).toEqual([Number(total[2]), Number(total[3])]);
    expect([sum(2), sum(3)]).toEqual([budget.totalEstimated, budget.totalPaid]);
  });

  it("leaves out the venue line when the venue entered nothing, and quotes and guards cells", () => {
    const csv = budgetCsv({
      venue: { estimated: null, paid: null },
      items: [
        {
          category: "Друго", name: '=HYPERLINK("x")', estimated: 10, paid: 5, notes: "ред 1\nред 2",
          payments: [{ amount: 5, paidOn: null, paidBy: "Ана; Марко", note: "@кеш" }],
        },
      ],
      totalEstimated: 10,
      totalPaid: 5,
    });
    const body = csv.slice(1).split("\r\n").slice(1).join("\r\n");
    expect(body).not.toContain("Локал");
    expect(body).toContain(`"'=HYPERLINK(""x"")"`);
    expect(body).toContain('"Ана; Марко"');
    expect(body).toContain('"ред 1\nред 2"');
    expect(body).toContain(";'@кеш;");
  });
});

describe("toKeepsakeBudget", () => {
  it("labels categories and keeps a custom 'other' label", () => {
    const item = { id: "1", event_id: "e", estimated_amount: 5, paid_amount: 1, notes: null, created_at: "t", updated_at: "t", payments: [] };
    const budget = toKeepsakeBudget({
      venue: { estimated_amount: 100, paid_amount: null },
      items: [
        { ...item, category: "photography", custom_label: null, name: "Фото" },
        { ...item, category: "other", custom_label: "Бербер", name: "Фризура" },
      ],
      totalEstimated: 110,
      totalPaid: 2,
      remaining: 108,
    });
    expect(budget.items.map((i) => i.category)).toEqual(["Фотографија", "Бербер"]);
    expect(budget.venue).toEqual({ estimated: 100, paid: null });
  });

  it("0201: carries each item's payments, and dayText prints a payment's day", () => {
    const budget = toKeepsakeBudget({
      venue: { estimated_amount: null, paid_amount: null },
      items: [
        {
          id: "1", event_id: "e", category: "photography", custom_label: null, name: "Фото", estimated_amount: 100, paid_amount: 60, notes: null,
          created_at: "t", updated_at: "t",
          payments: [
            { id: "p1", item_id: "1", amount: 40, paid_on: "2027-03-01", paid_by: "Ана", note: "Капаро", created_at: "t", updated_at: "t" },
            { id: "p2", item_id: "1", amount: 20, paid_on: null, paid_by: null, note: null, created_at: "t", updated_at: "t" },
          ],
        },
      ],
      totalEstimated: 100,
      totalPaid: 60,
      remaining: 40,
    });
    expect(budget.items[0]).toMatchObject({
      paid: 60,
      payments: [
        { amount: 40, paidOn: "2027-03-01", paidBy: "Ана", note: "Капаро" },
        { amount: 20, paidOn: null, paidBy: null, note: null },
      ],
    });
    expect(dayText("2027-03-01")).toBe("01.03.2027");
    expect(dayText(null)).toBeNull();
  });
});

describe("guestMenuText", () => {
  const menus = [
    { id: "m1", name: "Месо" },
    { id: "m2", name: "Риба" },
  ];
  it("lists the chosen menus of a confirmed guest", () => {
    expect(guestMenuText({ rsvp_status: "confirmed", party_size: 3, menu_counts: { m1: 2, m2: 1 } }, menus)).toBe("Месо ×2, Риба ×1");
  });
  it("gives the whole party the only menu", () => {
    expect(guestMenuText({ rsvp_status: "confirmed", party_size: 3, menu_counts: {} }, [menus[0]])).toBe("Месо ×3");
  });
  it("0181: names the children without a meal, and leaves them out of the only menu", () => {
    expect(guestMenuText({ rsvp_status: "confirmed", party_size: 3, menu_counts: { m1: 2 }, no_meal_count: 1 }, menus)).toBe("Месо ×2, без оброк ×1");
    expect(guestMenuText({ rsvp_status: "confirmed", party_size: 3, menu_counts: {}, no_meal_count: 1 }, [menus[0]])).toBe("Месо ×2, без оброк ×1");
  });
  it("is empty for a guest who is not coming", () => {
    expect(guestMenuText({ rsvp_status: "declined", party_size: 3, menu_counts: { m1: 3 } }, menus)).toBe("");
  });
});

describe("file names", () => {
  it("keeps Cyrillic, drops path and reserved characters", () => {
    expect(safeFileName("Ана Петрова", "Гостин")).toBe("Ана Петрова");
    expect(safeFileName("../../etc/passwd", "Гостин")).toBe("etc passwd");
    expect(safeFileName('Ана: "Тетка" <Роса>?', "Гостин")).toBe("Ана Тетка Роса");
    expect(safeFileName("  \u0000 ", "Гостин")).toBe("Гостин");
    expect(safeFileName(null, "Гостин")).toBe("Гостин");
    expect(safeFileName("а".repeat(200), "x")).toHaveLength(80);
  });

  it("numbers repeated names, case-insensitively", () => {
    expect(uniqueFileNames(["Ана Петрова.mp4", "Марко.mp4", "ана петрова.mp4", "Ана Петрова.mp4", "Ана Петрова (2).mp4"])).toEqual([
      "Ана Петрова.mp4",
      "Марко.mp4",
      "ана петрова (2).mp4",
      "Ана Петрова (3).mp4",
      "Ана Петрова (2) (2).mp4",
    ]);
  });

  it("names album files by number, uploader and time", () => {
    expect(albumEntryName({ path: "e/photos/x.jpg", uploaderName: "Тетка Роса", createdAt: "2027-06-12T18:05:00Z" }, 0)).toBe("001-Тетка-Роса-2005.jpg");
    expect(albumEntryName({ path: "e/photos/x.mp4", uploaderName: null, createdAt: "2027-06-12T18:05:00Z" }, 41)).toBe("042-gostin-2005.mp4");
  });

  it("sends the real name as RFC 5987 filename* with an ASCII fallback", () => {
    expect(attachmentDisposition("Свадбена книга — Ана & Марко.pdf", "svadbena-kniga.pdf")).toBe(
      `attachment; filename="svadbena-kniga.pdf"; filename*=UTF-8''${encodeURIComponent("Свадбена книга — Ана & Марко.pdf")}`,
    );
    expect(attachmentDisposition("a'(b)*.zip", 'x"y.zip')).toBe(`attachment; filename="x_y.zip"; filename*=UTF-8''a%27%28b%29%2A.zip`);
  });
});
