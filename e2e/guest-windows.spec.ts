import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { adminClient, openGuestRow, setUpCouple, uniqueId } from "./helpers";

// The windows over the guest list. "Прати покана" opens only the sending: in
// the middle of the screen, on a phone at its bottom edge, whole and without
// scrolling. In a guest's details a form takes the place of everything else,
// so its first field and its save button are both in view.

const LAPTOP = { width: 1470, height: 779 };
const PHONE = { width: 375, height: 780 };
test.use({ viewport: LAPTOP });
test.setTimeout(120_000);

/** The free space around a window, and how much of it can only be reached by scrolling. */
async function place(page: Page, dialog: Locator) {
  const { width, height } = page.viewportSize()!;
  const box = (await dialog.boundingBox())!;
  const scrolls = await dialog.locator(".gw-body").evaluate((e) => ({ down: e.scrollHeight - e.clientHeight, across: e.scrollWidth - e.clientWidth }));
  return { left: box.x, right: width - box.x - box.width, above: box.y, under: height - box.y - box.height, scrolls };
}

test("sending has its own small window, and a guest's forms open whole", async ({ page }) => {
  const couple = await setUpCouple(page);
  const admin = adminClient();
  const { data: event } = await admin.from("events").select("id").eq("couple_names", couple.coupleNames).single();
  const name = `Гостин Прозорец ${uniqueId()}`;
  const { error } = await admin.from("event_guests").insert({
    event_id: event!.id,
    full_name: name,
    phone: "+38970123456",
    email: `e2e-window-${uniqueId()}@example.com`,
    notes: "Доаѓаат со возот од Битола, бараат маса подалеку од музиката и столче за бебе.",
    party_size: 2,
  });
  expect(error).toBeNull();
  await page.goto("/couple/invitation");
  await page.getByRole("button", { name: "Генерирај линк" }).click();
  await expect(page.getByText(/\/invite\/[^/\s]+$/)).toBeVisible();

  for (const size of [LAPTOP, PHONE]) {
    await page.setViewportSize(size);
    await page.goto("/couple/guests");
    const row = await openGuestRow(page, name);

    await row.getByRole("button", { name: `Прати покана на ${name}` }).click();
    const send = page.getByRole("dialog", { name: "Прати покана" });
    for (const way of ["WhatsApp", "Viber", "SMS", "Email", "Копирај линк"]) {
      await expect(send.locator(".gw-send").getByText(way, { exact: true })).toBeInViewport({ ratio: 1 });
    }
    const sendPlace = await place(page, send);
    expect(sendPlace.scrolls).toEqual({ down: 0, across: 0 });
    expect(Math.abs(sendPlace.left - sendPlace.right)).toBeLessThanOrEqual(1);
    if (size === PHONE) expect([sendPlace.left, sendPlace.under]).toEqual([0, 0]);
    else expect(Math.abs(sendPlace.above - sendPlace.under)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(send).toBeHidden();

    await row.getByRole("button", { name: `Детали за ${name}` }).click();
    const card = page.getByRole("dialog", { name });
    await card.getByRole("button", { name: "Измени податоци" }).click();
    const form = card.getByRole("form", { name: "Измени податоци" });
    await expect(form.getByLabel("Име и презиме")).toBeInViewport({ ratio: 1 });
    await expect(form.getByRole("button", { name: "Зачувај податоци" })).toBeInViewport({ ratio: 1 });
    await expect(card.getByRole("button", { name: "Прати покана" })).toBeHidden();
    await form.getByRole("button", { name: "Откажи" }).click();
    await expect(card.getByRole("button", { name: "Измени податоци" })).toBeFocused();

    // A typed change adds "Зачувај" beside the field, inside the window.
    await card.getByLabel("Група / семејство").fill("Кумови");
    await expect(card.getByRole("button", { name: "Зачувај група" })).toBeVisible();
    expect((await place(page, card)).scrolls.across).toBe(0);
    await page.keyboard.press("Escape");
  }
});
