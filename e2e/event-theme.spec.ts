import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { adminClient, setUpCouple, uniqueId } from "./helpers";

// 0227: the couple picks one colour for the event; the panel, the public
// invitation and the guest pages take its shade. The default of a wedding is
// ivory/gold, a birthday and a christening have their own.

const token = (page: Page, name: string) => page.locator(".cs-page").first().evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);
const eventOf = async (coupleNames: string) => {
  const { data } = await adminClient().from("events").select("id, theme_id").eq("couple_names", coupleNames).single();
  return data!;
};

const IVORY_CARD = "#fffdf8";
const FOREST = { name: /Шумско зелена/, id: "forest", card: "#fbfefd", goldDark: "#205b45" };

test("the couple changes the colour, sees it live, cancels, saves it and finds it after a refresh", async ({ page }) => {
  const couple = await setUpCouple(page);
  const admin = adminClient();
  const { id: eventId } = await eventOf(couple.coupleNames);
  await admin.from("events").update({ event_type: "wedding" }).eq("id", eventId);

  await page.goto("/couple/account");
  const picker = page.getByTestId("theme-picker");
  await expect(picker.getByRole("radio", { name: /Слонова коска и злато/ })).toHaveAttribute("aria-checked", "true");
  await expect(picker.getByText("стандардна")).toBeVisible();
  expect(await token(page, "--cs-card")).toBe(IVORY_CARD);

  // A pick is previewed live, on the whole panel, before it is saved.
  await picker.getByRole("radio", { name: FOREST.name }).click();
  await expect(picker.getByRole("radio", { name: FOREST.name })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("theme-preview")).toHaveAttribute("data-preview-theme", FOREST.id);
  expect(await token(page, "--cs-card")).toBe(FOREST.card);
  expect(await token(page, "--cs-gold-dark")).toBe(FOREST.goldDark);
  expect((await eventOf(couple.coupleNames)).theme_id).toBeNull();

  // Откажи puts the saved colour back.
  await picker.getByRole("button", { name: "Откажи" }).click();
  expect(await token(page, "--cs-card")).toBe(IVORY_CARD);
  await expect(picker.getByRole("radio", { name: /Слонова коска и злато/ })).toHaveAttribute("aria-checked", "true");

  // Save it.
  await picker.getByRole("radio", { name: FOREST.name }).click();
  await picker.getByRole("button", { name: "Зачувај боја" }).click();
  await expect(picker.getByText("Бојата е зачувана.")).toBeVisible();
  expect((await eventOf(couple.coupleNames)).theme_id).toBe(FOREST.id);

  // Every page of the panel has it, also after a full reload.
  await page.goto("/couple/budget");
  expect(await token(page, "--cs-card")).toBe(FOREST.card);
  await page.goto("/couple/account");
  await page.reload();
  expect(await token(page, "--cs-gold-dark")).toBe(FOREST.goldDark);
  await expect(page.getByTestId("theme-picker").getByRole("radio", { name: FOREST.name })).toHaveAttribute("aria-checked", "true");

  // Back to the standard saves "no pick".
  await page.getByTestId("theme-picker").getByRole("radio", { name: /Слонова коска и злато/ }).click();
  await page.getByRole("button", { name: "Зачувај боја" }).click();
  await expect(page.getByText("Бојата е зачувана.")).toBeVisible();
  expect((await eventOf(couple.coupleNames)).theme_id).toBeNull();
  expect(await token(page, "--cs-card")).toBe(IVORY_CARD);
});

test("a birthday has its own standard colour, marked as such", async ({ page }) => {
  const couple = await setUpCouple(page);
  const { id: eventId } = await eventOf(couple.coupleNames);
  await adminClient().from("events").update({ event_type: "birthday" }).eq("id", eventId);

  await page.goto("/couple/account");
  const picker = page.getByTestId("theme-picker");
  await expect(picker.getByRole("radio", { name: /Нежна роза/ })).toHaveAttribute("aria-checked", "true");
  await expect(picker.getByRole("radio", { name: /Нежна роза/ }).getByText("стандардна")).toBeVisible();
  expect(await token(page, "--cs-card")).toBe("#fefbfb");
});

test("the colour reaches the public invitation, yields to a palette chosen for the invitation", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  const admin = adminClient();
  const { id: eventId } = await eventOf(couple.coupleNames);
  const slug = `thm${uniqueId()}`.slice(0, 20);
  await admin.from("event_invitations").insert({ event_id: eventId, template_id: "romantic-floral", public_slug: slug });

  // No pick: the invitation is as it was saved (the template's own).
  await anonPage.goto(`/invite/${slug}`);
  await expect(anonPage.locator("main[data-invitation-palette]")).toHaveAttribute("data-invitation-palette", "template");

  // A pick recolours it with the matching palette.
  await admin.from("events").update({ theme_id: "sage" }).eq("id", eventId);
  await anonPage.reload();
  const main = anonPage.locator("main[data-invitation-palette]");
  await expect(main).toHaveAttribute("data-invitation-palette", "sage");

  // The couple's editor preview agrees with what guests see.
  await page.goto("/couple/invitation");
  await expect(page.locator("[data-preview]")).toHaveAttribute("data-invitation-palette", "sage");

  // A palette chosen for the invitation itself wins.
  await admin.from("event_invitations").update({ palette_id: "burgundy" }).eq("event_id", eventId);
  await anonPage.reload();
  await expect(main).toHaveAttribute("data-invitation-palette", "burgundy");

  // An id that is no longer approved is the standard, not an error.
  await admin.from("event_invitations").update({ palette_id: null }).eq("event_id", eventId);
  await admin.from("events").update({ theme_id: "retired-colour" }).eq("id", eventId);
  await anonPage.reload();
  await expect(main).toHaveAttribute("data-invitation-palette", "template");
  await page.goto("/couple/account");
  expect(await token(page, "--cs-card")).toBe(IVORY_CARD);
});

test("leaving the page without saving puts the colour back, and the checklist score follows the theme", async ({ page }) => {
  const couple = await setUpCouple(page);
  await page.goto("/couple/account");
  await page.getByRole("radio", { name: /Бордо/ }).click();
  // Client-side navigation, so the panel's root stays mounted.
  await page.getByRole("navigation", { name: "Главна навигација" }).getByRole("link", { name: /Буџет/ }).click();
  await expect(page).toHaveURL(/\/couple\/budget/);
  await expect.poll(() => token(page, "--cs-card")).toBe(IVORY_CARD);

  await adminClient().from("events").update({ theme_id: "burgundy" }).eq("id", (await eventOf(couple.coupleNames)).id);
  await page.goto("/couple/checklist");
  await expect(page.locator(".ck-score-total")).toHaveCSS("color", "rgb(107, 25, 50)");
});

test("the colour recolours the invitation in every package, and the design's own colours stay one click away", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  const admin = adminClient();
  const { id: eventId } = await eventOf(couple.coupleNames);
  const slug = `thm${uniqueId()}`.slice(0, 20);
  await admin.from("event_invitations").insert({ event_id: eventId, template_id: "romantic-floral", public_slug: slug });
  await admin.from("events").update({ theme_id: "sage" }).eq("id", eventId);

  const main = anonPage.locator("main[data-invitation-palette]");
  await anonPage.goto(`/invite/${slug}`);
  await expect(main).toHaveAttribute("data-invitation-palette", "sage");

  await page.goto("/couple/invitation");
  const preview = page.locator("[data-preview]");
  await expect(page.getByRole("button", { name: /Бојата на настанот/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Оригинални бои на дизајнот" }).click();
  await expect(preview).toHaveAttribute("data-invitation-palette", "template");
  await page.getByRole("button", { name: "Зачувај промени" }).click();
  await expect(page.getByText("Поканата е зачувана.")).toBeVisible();
  await anonPage.reload();
  await expect(main).toHaveAttribute("data-invitation-palette", "template");

  // Kept after a refresh, and back to the event's colour.
  await page.reload();
  await expect(page.getByRole("button", { name: "Оригинални бои на дизајнот" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /Бојата на настанот/ }).click();
  await expect(preview).toHaveAttribute("data-invitation-palette", "sage");
});

test("the API takes only an approved colour", async ({ page }) => {
  await setUpCouple(page);
  await page.goto("/couple/account");
  // From the page itself, as the picker does (same origin, same cookies).
  const send = (theme_id: string | null) =>
    page.evaluate(async (body) => {
      const res = await fetch("/api/couple/theme", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    }, { theme_id });
  expect((await send("hot-pink")).status).toBe(400);
  const ok = await send("dusty-blue");
  expect(ok.status).toBe(200);
  expect(ok.json).toEqual({ theme_id: "dusty-blue" });
  expect((await send(null)).status).toBe(200);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the picker fits a 390 px screen and a pick repaints the page", async ({ page }) => {
    await setUpCouple(page);
    await page.goto("/couple/account");
    await page.getByRole("radio", { name: /Бордо/ }).click();
    expect(await token(page, "--cs-gold-dark")).toBe("#6b1932");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
