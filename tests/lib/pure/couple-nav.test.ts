import { describe, it, expect } from "vitest";
import { buildCoupleNavItems, matchCoupleNavItem } from "@/components/couple/shell/nav";
import { COUPLE_DOWNLOADS_HREF } from "@/lib/couple/access";

// D3: no "coming soon" placeholders in the couple's navigation.
describe("couple navigation", () => {
  it("has no placeholder items", () => {
    const items = buildCoupleNavItems([{ id: "r1", name: "Сала" }]);
    expect(items.filter((i) => !i.ready)).toEqual([]);
  });

  it("hides the unfinished messages page and lists album and greetings", () => {
    const hrefs = buildCoupleNavItems([]).map((i) => i.href);
    expect(hrefs).not.toContain("/couple/messages");
    expect(hrefs).toEqual(expect.arrayContaining(["/couple/album", "/couple/greetings"]));
  });

  it("places the vendor-partners entry right after Известувања, ungated", () => {
    const items = buildCoupleNavItems([]);
    const notifIndex = items.findIndex((i) => i.href === "/couple/notifications");
    const partnersIndex = items.findIndex((i) => i.href === "/couple/partners");
    expect(partnersIndex).toBe(notifIndex + 1);
    expect(items[partnersIndex].feature).toBeUndefined();
  });
});

describe("couple navigation: downloads", () => {
  it("lists the keepsake download, never locked (group A task 7)", () => {
    const item = buildCoupleNavItems([]).find((i) => i.href === COUPLE_DOWNLOADS_HREF);
    expect(item).toBeDefined();
    expect(item!.feature).toBeUndefined();
  });
});

describe("couple navigation: account", () => {
  it("lists Сметка just before Поддршка, never locked (group D 4b)", () => {
    const items = buildCoupleNavItems([]);
    const index = items.findIndex((i) => i.href === "/couple/account");
    expect(items[index]).toMatchObject({ label: "Сметка", ready: true });
    expect(items[index].feature).toBeUndefined();
    expect(items[index + 1].href).toBe("/couple/support");
    expect(matchCoupleNavItem("/couple/account", items)?.href).toBe("/couple/account");
  });
});

describe("couple navigation: numbered steps", () => {
  it("numbers the steps in order, one seating step per room", () => {
    const items = buildCoupleNavItems([{ id: "r1", name: "Сала" }, { id: "r2", name: "Тераса" }]);
    expect(items.filter((i) => i.step).map((i) => [i.step, i.label])).toEqual([
      [1, "Агенда"], [2, "Мени"], [3, "Покана"], [4, "Гости"],
      [5, "Распоред — Сала"], [6, "Распоред — Тераса"],
      [7, "Буџет"], [8, "Чеклиста"], [9, "Албум"], [10, "Честитки"], [11, "Преземи сè"],
    ]);
  });

  it("has no seating step without rooms (mini-event)", () => {
    const items = buildCoupleNavItems([]);
    expect(items.some((i) => i.href.startsWith("/couple/seating"))).toBe(false);
    expect(items.filter((i) => i.step).length).toBe(9);
  });
});

describe("matchCoupleNavItem", () => {
  const items = buildCoupleNavItems([]);

  it("matches the exact and prefixed routes", () => {
    expect(matchCoupleNavItem("/couple", items)?.href).toBe("/couple");
    expect(matchCoupleNavItem("/couple/budget", items)?.href).toBe("/couple/budget");
  });

  it("returns undefined for a route with no nav entry (e.g. /couple/packages), instead of falling back to the first item", () => {
    expect(matchCoupleNavItem("/couple/packages", items)).toBeUndefined();
  });
});
