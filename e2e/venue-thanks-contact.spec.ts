import { test, expect } from "./fixtures";
import { createEventWithCouple, createVenueAndSignIn, elevateAsOwner, loginCouple } from "./helpers";

// 0215: the venue profile has an optional e-mail and website; the couple sees
// them on the closing "Благодарност" screen only when they are filled in.
test("venue enters e-mail and website, the couple sees them on Благодарност (and nothing when empty)", async ({ page, anonPage }) => {
  const account = await createVenueAndSignIn(page);
  const couple = await createEventWithCouple(page, account);

  // The couple signs in from its own browser.
  await loginCouple(anonPage, couple);

  // Empty: only the venue's name, no e-mail or web rows, no empty links.
  const venueBox = anonPage.locator(".st-thanks-venue");
  await anonPage.goto("/couple/thanks");
  await expect(venueBox.getByText(account.venueName, { exact: true })).toBeVisible();
  await expect(venueBox.locator("a")).toHaveCount(0);

  // The venue's owner fills the profile (settings need the owner's elevation, done after the navigation).
  await page.goto("/venue/settings");
  await elevateAsOwner(page, account);
  await page.locator("#venue-address").fill("ул. Маршал Тито 1, Радовиш");
  await page.locator("#venue-phone").fill("+389 70 111 222");

  // Bad values are explained and nothing is saved.
  await page.locator("#venue-email").fill("nema-at");
  await page.getByRole("button", { name: "Зачувај профил" }).click();
  await expect(page.getByText("Внесете важечка е-пошта.")).toBeVisible();
  await page.locator("#venue-email").fill("info@primer.mk");
  await page.locator("#venue-website").fill("http://primer.mk");
  await page.getByRole("button", { name: "Зачувај профил" }).click();
  await expect(page.getByText("Веб-адресата мора да почнува со https://")).toBeVisible();

  await page.locator("#venue-website").fill("https://primer.mk");
  await page.getByRole("button", { name: "Зачувај профил" }).click();
  await expect(page.getByText("Зачувано.")).toBeVisible();

  // Persisted on the venue side.
  await page.reload();
  await elevateAsOwner(page, account);
  await expect(page.locator("#venue-email")).toHaveValue("info@primer.mk");
  await expect(page.locator("#venue-website")).toHaveValue("https://primer.mk");

  // The couple now sees all four contact lines, as real links.
  await anonPage.reload();
  await expect(venueBox.getByText("ул. Маршал Тито 1, Радовиш")).toBeVisible();
  await expect(venueBox.getByRole("link", { name: "+389 70 111 222" })).toHaveAttribute("href", "tel:+38970111222");
  await expect(venueBox.getByRole("link", { name: "info@primer.mk" })).toHaveAttribute("href", "mailto:info@primer.mk");
  const web = venueBox.getByRole("link", { name: "https://primer.mk" });
  await expect(web).toHaveAttribute("href", "https://primer.mk");
  await expect(web).toHaveAttribute("rel", /noopener/);

  // Clearing the two new fields removes their rows again (no empty lines), the rest stays.
  await page.locator("#venue-email").fill("");
  await page.locator("#venue-website").fill("");
  await page.getByRole("button", { name: "Зачувај профил" }).click();
  await expect(page.getByText("Зачувано.")).toBeVisible();
  await anonPage.reload();
  await expect(venueBox.getByRole("link", { name: "info@primer.mk" })).toHaveCount(0);
  await expect(venueBox.getByRole("link", { name: "https://primer.mk" })).toHaveCount(0);
  await expect(venueBox.getByRole("link")).toHaveCount(1);
  await expect(venueBox.getByText("ул. Маршал Тито 1, Радовиш")).toBeVisible();
});
