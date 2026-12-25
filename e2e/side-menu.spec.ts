import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createVenueAndSignIn, elevateAsOwner, setUpCouple } from "./helpers";

// The side menu on a computer. In an ordinary laptop window the whole of it is
// in view; in a shorter one only the list scrolls, between the name on top and
// the last block. Hidden, nothing of it stays but the button that brings it back.

const LAPTOP = { width: 1470, height: 779 };
const SHORT = { width: 1366, height: 600 };
test.use({ viewport: LAPTOP });
test.setTimeout(120_000);

const hiddenPart = (list: Locator) => list.evaluate((e) => ({ down: e.scrollHeight - e.clientHeight, across: e.scrollWidth - e.clientWidth }));
/** What says that the list goes on: how far its lower edge fades, and its bar. */
const goesOn = (list: Locator) =>
  list.evaluate((e) => {
    const style = getComputedStyle(e);
    return { fade: style.getPropertyValue("--nav-down"), bar: style.scrollbarWidth };
  });

async function hidesWhole(page: Page) {
  const menu = page.locator("#panel-nav");
  const title = page.locator("header.top .page-title");
  await page.getByRole("button", { name: "Сокриј мени" }).click();
  await expect(menu).toBeHidden();
  const back = page.getByRole("button", { name: /^Мени/ });
  await expect(back).toBeVisible();
  // The button stands in the header, before the title and not on it.
  const [b, t, h] = await Promise.all([back, title, page.locator("header.top")].map(async (l) => (await l.boundingBox())!));
  expect(b.x + b.width).toBeLessThan(t.x);
  expect(b.y).toBeGreaterThanOrEqual(h.y);
  expect(b.y + b.height).toBeLessThanOrEqual(h.y + h.height);
  expect(h.x).toBe(0);
  await back.click();
  await expect(menu).toBeVisible();
  await expect(page.getByRole("button", { name: "Сокриј мени" })).toBeFocused();
}

test("the couple's side menu is whole in a laptop window and hides whole", async ({ page }) => {
  await setUpCouple(page);
  await page.goto("/couple/guests");
  const menu = page.locator("#panel-nav");
  const list = menu.getByRole("navigation");
  expect(await hiddenPart(list)).toEqual({ down: 0, across: 0 });
  for (const link of await menu.getByRole("link").all()) await expect(link).toBeInViewport({ ratio: 1 });

  await page.setViewportSize(SHORT);
  expect((await hiddenPart(list)).down).toBeGreaterThan(0);
  expect((await hiddenPart(menu)).down).toBe(0);
  await expect.poll(() => goesOn(list)).toEqual({ fade: "28px", bar: "none" });
  await page.emulateMedia({ reducedMotion: "reduce" }); // no animation, so no faded edge: the bar stays
  await expect.poll(() => goesOn(list)).toEqual({ fade: "0px", bar: "thin" });
  await page.emulateMedia({ reducedMotion: null });
  await list.getByRole("link", { name: "Сметка" }).click();
  await page.waitForURL("**/couple/account");
  await expect(menu.getByText("Вашиот настан")).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole("link", { name: "Поддршка" })).toBeInViewport({ ratio: 1 });
  // Opened straight from its address, a page low in the list shows its own link.
  await page.reload();
  await expect(list.getByRole("link", { name: "Сметка" })).toBeInViewport({ ratio: 1 });

  await page.setViewportSize(LAPTOP);
  await hidesWhole(page);
});

test("the venue's side menu is whole in a laptop window and hides whole", async ({ page }) => {
  const account = await createVenueAndSignIn(page);
  await elevateAsOwner(page, account);
  const menu = page.locator("#panel-nav");
  expect(await hiddenPart(menu.getByRole("navigation"))).toEqual({ down: 0, across: 0 });
  for (const link of await menu.getByRole("link").all()) await expect(link).toBeInViewport({ ratio: 1 });
  await hidesWhole(page);
});

test("a list that opens over the page stays beside the side menu, not under it", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  const account = await createVenueAndSignIn(page);
  await elevateAsOwner(page, account); // "Клиенти" is a manager's page
  const menu = page.locator("#panel-nav");
  await menu.getByRole("link", { name: "Клиенти" }).click();
  await page.waitForURL("**/venue/clients");
  await page.getByRole("button", { name: "Повеќе видови" }).click();
  const list = page.getByRole("menu", { name: "Сите видови настани" });
  await expect(list).toBeVisible();
  const [m, l] = await Promise.all([menu, list].map(async (box) => (await box.boundingBox())!));
  expect(l.x).toBeGreaterThanOrEqual(m.x + m.width);
  expect(l.x + l.width).toBeLessThanOrEqual(1366);
});
