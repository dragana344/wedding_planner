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
  it("lists the nine steps of the design, one seating entry per room (both step 4)", () => {
    const items = buildCoupleNavItems([{ id: "r1", name: "Сала" }, { id: "r2", name: "Тераса" }]);
    expect(items.filter((i) => i.step).map((i) => [i.step, i.label])).toEqual([
      [1, "Агенда"], [2, "Покана"], [3, "Гости и потврди"],
      [4, "Маси и покани: Сала"], [4, "Маси и покани: Тераса"],
      [5, "Потсетник"], [6, "Видео-честитки"], [7, "Фотографии"],
      [8, "Чеклиста"], [9, "Пакети"],
    ]);
  });

  it("gives a mini-event a step 4 without a seating editor", () => {
    const items = buildCoupleNavItems([]);
    expect(items.some((i) => i.href.startsWith("/couple/seating"))).toBe(false);
    expect(items.filter((i) => i.step).map((i) => i.step)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // Sending is a letter, not a table, and it needs the personal links of the package.
    expect(items.find((i) => i.step === 4)).toMatchObject({ label: "Испраќање покани", icon: "mail", feature: "personal_invite_links" });
  });

  it("keeps Мени outside the steps, ungrouped at the top", () => {
    const menu = buildCoupleNavItems([]).find((i) => i.href === "/couple/menu");
    expect(menu?.group).toBeUndefined();
    expect(menu?.step).toBeUndefined();
  });

  it("has unique hrefs (they are the React keys)", () => {
    const hrefs = buildCoupleNavItems([{ id: "r1", name: "Сала" }]).map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe("matchCoupleNavItem", () => {
  const items = buildCoupleNavItems([]);

  it("matches the exact and prefixed routes", () => {
    expect(matchCoupleNavItem("/couple", items)?.href).toBe("/couple");
    expect(matchCoupleNavItem("/couple/budget", items)?.href).toBe("/couple/budget");
    expect(matchCoupleNavItem("/couple/guests", items)?.href).toBe("/couple/guests");
  });

  it("returns undefined for a route with no nav entry (e.g. /couple/messages), instead of falling back to the first item", () => {
    expect(matchCoupleNavItem("/couple/messages", items)).toBeUndefined();
  });
});

describe("matchCoupleNavItem with a #hash", () => {
  const items = buildCoupleNavItems([]);

  it("lights the entry of the hash on Гости, and Гости itself without one", () => {
    expect(matchCoupleNavItem("/couple/guests", items, "#reminder")?.step).toBe(5);
    expect(matchCoupleNavItem("/couple/guests", items, "#invites")?.step).toBe(4);
    expect(matchCoupleNavItem("/couple/guests", items, "")?.step).toBe(3);
    expect(matchCoupleNavItem("/couple/guests", items, "#g-123")?.step).toBe(3);
  });

  it("matches whole path segments", () => {
    expect(matchCoupleNavItem("/couple/menus-old", items)).toBeUndefined();
    expect(matchCoupleNavItem("/couple/guests/print", items)?.href).toBe("/couple/guests");
  });
});

describe("couple navigation: guided flow", () => {
  it("has no entry for the thank-you screen (it is reached from the last step and from Почетна)", () => {
    const items = buildCoupleNavItems([]);
    expect(items.some((i) => i.href === "/couple/thanks")).toBe(false);
    expect(matchCoupleNavItem("/couple/thanks", items)).toBeUndefined();
  });
});
