import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { adminClient, setUpCouple } from "./helpers";

// 0222: the couple picks a font and a colour palette for the invitation; the
// live preview is the real invitation page, and the public page shows the
// saved choice, including the RSVP form and the "Каде седам?" finder.

const FOREST_TEXT = "rgb(243, 238, 223)";
const FOREST_ACCENT = "rgb(79, 93, 58)";

const preview = (page: Page) => page.locator("[data-preview]");
const namesIn = (root: Locator, coupleNames: string) => root.locator("h1, p", { hasText: coupleNames }).first();
const family = (el: Locator) => el.evaluate((node) => getComputedStyle(node).fontFamily);
const color = (el: Locator) => el.evaluate((node) => getComputedStyle(node).color);
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("the couple picks a font and colours, the preview follows, and the public invitation shows them", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  const inviteRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/invite/")) inviteRequests.push(request.url());
  });

  await page.goto("/couple/invitation");
  const box = preview(page);
  await expect(box).toHaveAttribute("data-invitation-font", "template");
  await expect(box).toHaveAttribute("data-invitation-palette", "template");
  // The preview is the real page: couple names, the RSVP form and the date.
  await expect(namesIn(box, couple.coupleNames)).toBeVisible();
  const templateFamily = await family(namesIn(box, couple.coupleNames));
  const templateColor = await color(namesIn(box, couple.coupleNames));

  // Pick a font and a palette: the preview changes at once, nothing is saved yet.
  await page.getByRole("button", { name: "Елегантен курзив" }).click();
  await page.getByRole("button", { name: /Шумско зелена/ }).click();
  await expect(box).toHaveAttribute("data-invitation-font", "serif");
  await expect(box).toHaveAttribute("data-invitation-palette", "forest");
  const pickedFamily = await family(namesIn(box, couple.coupleNames));
  expect(pickedFamily).not.toBe(templateFamily);
  expect(await color(namesIn(box, couple.coupleNames))).toBe(FOREST_TEXT);
  expect(await color(namesIn(box, couple.coupleNames))).not.toBe(templateColor);
  expect(await box.evaluate((node) => getComputedStyle(node).backgroundImage)).toContain("gradient");

  // The panel's own form resets do not reach the preview: its fields keep the public page's styling.
  const nameField = box.getByLabel("Име и презиме");
  expect(await nameField.evaluate((node) => parseFloat(getComputedStyle(node).borderTopWidth))).toBeGreaterThan(0);
  expect(await nameField.evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(150);
  // Its answer grid is one column in the narrow box, and nothing in it spills out of the frame.
  expect(await page.locator(".inv-preview").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);

  // The preview is only looked at: nothing in it can be pressed or sent.
  await expect(box).toHaveAttribute("inert", "");
  // A forced click on the preview's answer button changes nothing (it would select the answer if it were live).
  const previewYes = box.getByRole("button", { name: "Ќе присуствувам", includeHidden: true });
  await previewYes.click({ force: true });
  await expect(previewYes).toHaveAttribute("aria-pressed", "false");
  expect(inviteRequests).toEqual([]);

  await page.getByRole("button", { name: "Генерирај линк" }).click();
  await expect(page.getByText("Поканата е зачувана.")).toBeVisible();
  const link = page.getByText(/\/invite\/[^/\s]+$/);
  const slug = new URL((await link.textContent())!.trim()).pathname.split("/").pop()!;

  // Saved: it is there after a reload, picked in the editor and drawn in the preview.
  await page.reload();
  await expect(page.getByRole("button", { name: "Елегантен курзив" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /Шумско зелена/ })).toHaveAttribute("aria-pressed", "true");
  await expect(preview(page)).toHaveAttribute("data-invitation-palette", "forest");

  // The public invitation shows the same font and colours as the preview did.
  await anonPage.goto(`/invite/${slug}`);
  const main = anonPage.locator("main[data-invitation-font]");
  await expect(main).toHaveAttribute("data-invitation-font", "serif");
  await expect(main).toHaveAttribute("data-invitation-palette", "forest");
  const publicNames = namesIn(main, couple.coupleNames);
  await expect(publicNames).toBeVisible();
  expect(await family(publicNames)).toBe(pickedFamily);
  expect(await color(publicNames)).toBe(FOREST_TEXT);

  // RsvpForm: the chosen answer is drawn in the palette's accent.
  const yes = anonPage.getByRole("button", { name: "Ќе присуствувам" });
  await yes.click();
  await expect(yes).toHaveCSS("background-color", FOREST_ACCENT);

  // SeatFinder (when the event's package has seating): its text takes the palette's colour.
  const finder = anonPage.getByRole("region", { name: "Каде седам?" });
  if ((await finder.count()) > 0) {
    await expect(finder.getByText("Вашето име (како на поканата)")).toHaveCSS("color", FOREST_TEXT);
    await expect(finder.getByRole("button", { name: "Најди ја мојата маса" })).toHaveCSS("color", FOREST_TEXT);
  } else {
    test.info().annotations.push({ type: "note", description: "no 'Каде седам?' on this event (package without seating): SeatFinder colours not checked here" });
  }

  // Going back to the template's own font and colours is saved too.
  await page.getByRole("button", { name: "Според дизајнот" }).first().click();
  await page.getByRole("button", { name: "Според дизајнот" }).last().click();
  await page.getByRole("button", { name: "Зачувај промени" }).click();
  await expect(page.getByText("Поканата е зачувана.")).toBeVisible();
  await anonPage.reload();
  await expect(anonPage.locator("main[data-invitation-font]")).toHaveAttribute("data-invitation-palette", "template");
});

test("the pickers are open when the premium designs are locked: every package has them (0231)", async ({ page }) => {
  const couple = await setUpCouple(page);
  const admin = adminClient();
  const { data: event } = await admin.from("events").select("id").eq("couple_names", couple.coupleNames).single();
  await admin.from("event_feature_overrides").upsert({ event_id: event!.id, feature_key: "invitation_all_templates", enabled: false });

  await page.goto("/couple/invitation");
  for (const name of [/^Фонт/, /^Бои/]) {
    const group = page.getByRole("group", { name });
    await expect(group.getByText(/заклучено/)).toHaveCount(0);
    for (const button of await group.getByRole("button").all()) await expect(button).toBeEnabled();
  }
  await page.getByRole("button", { name: "Елегантен курзив" }).click();
  await page.getByRole("button", { name: /Шумско зелена/ }).click();
  await page.getByRole("button", { name: "Генерирај линк" }).click();
  await expect(page.getByText("Поканата е зачувана.")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the pickers, the preview and the public page fit a 390 px screen", async ({ page, anonPage }) => {
    const couple = await setUpCouple(page);
    await page.goto("/couple/invitation");
    await page.getByRole("button", { name: "Рачно пишан" }).click();
    await page.getByRole("button", { name: /Бордо/ }).click();

    const box = preview(page);
    await expect(box).toHaveAttribute("data-invitation-font", "hand");
    await expect(box).toHaveAttribute("data-invitation-palette", "burgundy");
    expect(await overflowX(page), "the editor scrolls sideways").toBeLessThanOrEqual(0);

    // The preview sits inside its frame: the names do not run out of it.
    const frame = page.locator(".inv-preview");
    const frameBox = (await frame.boundingBox())!;
    const namesBox = (await namesIn(box, couple.coupleNames).boundingBox())!;
    expect(namesBox.x).toBeGreaterThanOrEqual(frameBox.x - 1);
    expect(namesBox.x + namesBox.width).toBeLessThanOrEqual(frameBox.x + frameBox.width + 1);
    expect(await frame.evaluate((node) => node.scrollWidth - node.clientWidth), "the preview scrolls sideways").toBeLessThanOrEqual(0);

    // Touch targets of the pickers are at least 44 px tall.
    for (const name of ["Рачно пишан", /Бордо/]) {
      expect((await page.getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }

    await page.getByRole("button", { name: "Генерирај линк" }).click();
    await expect(page.getByText("Поканата е зачувана.")).toBeVisible();
    const slug = new URL((await page.getByText(/\/invite\/[^/\s]+$/).textContent())!.trim()).pathname.split("/").pop()!;

    await anonPage.setViewportSize({ width: 390, height: 844 });
    await anonPage.goto(`/invite/${slug}`);
    await expect(anonPage.locator("main")).toHaveAttribute("data-invitation-palette", "burgundy");
    await expect(namesIn(anonPage.locator("main"), couple.coupleNames)).toBeVisible();
    expect(await overflowX(anonPage), "the public invitation scrolls sideways").toBeLessThanOrEqual(0);
  });
});
