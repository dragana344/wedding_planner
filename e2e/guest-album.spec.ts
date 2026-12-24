import fs from "fs";
import { test, expect } from "./fixtures";
import { setUpCouple } from "./helpers";

// Session 4 acceptance: a guest on a phone opens the album link and uploads
// ten photos; the couple sees them, hides one and downloads the album as a
// ZIP. (0151: greetings moved to the invitation — see invitation-rsvp.spec.)
// Group D: the guest sees their own uploads on the same phone and can delete
// any of them; the couple's moderation is not shown to the guest.

test("guest uploads photos; the couple moderates and downloads", async ({ page, anonPage }) => {
  await setUpCouple(page);
  await page.goto("/couple/album");
  await expect(page.getByText("Сè уште нема фотографии ни видеа.", { exact: false })).toBeVisible();
  // The address gets its origin in the browser, a moment after the page shows.
  await expect(page.locator(".s4-link")).toHaveText(/^https?:/);
  const guestUrl = new URL((await page.locator(".s4-link").textContent())!);

  // The guest, on a phone.
  await anonPage.setViewportSize({ width: 390, height: 844 });
  await anonPage.goto(guestUrl.pathname);
  // A real JPEG from the browser's own encoder, so it can be decoded and re-encoded.
  const dataUrl = await anonPage.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#b8913a";
    ctx.fillRect(0, 0, 640, 480);
    return canvas.toDataURL("image/jpeg", 0.8);
  });
  const JPEG = Buffer.from(dataUrl.split(",")[1], "base64");
  await anonPage.getByLabel("Вашето име (не е задолжително)").fill("Тетка Роса");
  await anonPage.getByLabel(/Се согласувам фотографиите и видеата да бидат прикажани/).check();
  await anonPage.getByLabel("Изберете фотографии и видеа").setInputFiles(
    Array.from({ length: 10 }, (_, i) => ({ name: `IMG_${i}.jpg`, mimeType: "image/jpeg", buffer: JPEG })),
  );
  await expect(anonPage.getByText("10 прикачени", { exact: true })).toBeVisible({ timeout: 60_000 });
  // Nothing failed, waited or was skipped (not role=alert: Next's route announcer has it too).
  await expect(anonPage.locator(".ga-error, .ga-problems, .ga-notice")).toHaveCount(0);
  await expect(anonPage.getByRole("button", { name: "Обиди се повторно" })).toHaveCount(0);

  // "Вашите прикачени": the guest's own ten, on this phone; one is deleted again.
  const mine = anonPage.getByRole("region", { name: "Вашите прикачени" });
  await expect(mine.getByRole("img", { name: "Фотографија" })).toHaveCount(10);
  anonPage.once("dialog", (dialog) => void dialog.accept());
  await mine.getByRole("button", { name: "Избриши" }).first().click();
  await expect(mine.getByRole("img", { name: "Фотографија" })).toHaveCount(9);
  // Still there after a reload: the cookie remembers the phone.
  await anonPage.reload();
  await expect(anonPage.getByRole("region", { name: "Вашите прикачени" }).getByRole("img", { name: "Фотографија" })).toHaveCount(9);

  // Greetings are no longer sent from here.
  await expect(anonPage.getByRole("button", { name: "Испрати честитка" })).toHaveCount(0);

  // The couple.
  await page.reload();
  const photos = page.getByRole("img", { name: "Фотографија од Тетка Роса" });
  await expect(photos).toHaveCount(9);
  const first = page.locator("[data-testid^='photo-']").first();
  await first.getByRole("button", { name: "Скриј" }).click();
  await expect(first.getByText("Скриена")).toBeVisible();
  // The guest isn't told: the hidden photo is still among their own.
  await anonPage.reload();
  await expect(anonPage.getByRole("region", { name: "Вашите прикачени" }).getByRole("img", { name: "Фотографија" })).toHaveCount(9);

  // Through the link, like the couple would (the session cookie is Secure, so
  // Playwright's API client wouldn't send it over http to 127.0.0.1).
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Преземи ги сите" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^album-\d{4}-\d{2}-\d{2}-del-1\.zip$/);
  const bytes = fs.readFileSync((await download.path())!);
  expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304"); // "PK\x03\x04"

  await page.goto("/couple/album/qr?format=a6&count=4&numbered=1");
  await expect(page.getByText("Создаваме спомени што траат засекогаш", { exact: false })).toHaveCount(4);
  await expect(page.getByText("Маса 4")).toBeVisible();
  // On paper only the cards stand, from its corner: the four of them end where the A4 sheet does (210 x 297 mm).
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.emulateMedia({ media: "print" });
  const last = (await page.locator(".s4-card").last().boundingBox())!;
  expect([last.x + last.width, last.y + last.height].map(Math.round)).toEqual([794, 1123]);
});

// The production build answers with the live site's security policy, so a download that needs what it refuses fails here too.
test("the couple downloads the QR card as a PDF", async ({ page }) => {
  await setUpCouple(page);
  await page.goto("/couple/album/qr");
  // The code is drawn in the browser: once it shows, the buttons work too.
  await expect(page.locator(".s4-card-qr svg").first()).toBeVisible();
  await page.getByRole("button", { name: "Преземи или печати" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Преземи PDF" }).click();
  const refused = page.locator(".s4-error").innerText().then((text) => Promise.reject(new Error(text)));
  const file = await Promise.race([download, refused]);
  expect(file.suggestedFilename()).toBe("qr-kod-album-a6.pdf");
  expect(fs.readFileSync((await file.path())!).subarray(0, 5).toString()).toBe("%PDF-");
});

test("an unknown album link shows a friendly not-found page", async ({ anonPage }) => {
  await anonPage.goto(`/e/${"x".repeat(24)}`);
  await expect(anonPage.getByRole("heading", { name: "Албумот не постои" })).toBeVisible();
});
