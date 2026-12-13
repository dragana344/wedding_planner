import { test, expect } from "./fixtures";
import type { APIRequestContext, Page } from "@playwright/test";
import { adminClient, setUpCouple, uniqueId } from "./helpers";

// Group D: the agenda saves by itself, an item can carry a photo, and who sees
// an item depends on its audience and on the guest's attendance.

// A real 1x1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const photoFile = { name: "ceremony.png", mimeType: "image/png", buffer: PNG };

/**
 * The photo route answers 307 to a short signed Storage link. A browser cannot
 * decode that image in this suite: the production CSP carries
 * upgrade-insecure-requests, which turns the local http Supabase link into
 * https (nothing listens there). On a real https Supabase the redirect target
 * is allowed by img-src. So the check goes one level down: the route redirects
 * to a signed link and that link serves a real image. The matching CSP
 * messages of the <img> are dropped from the watch for the same reason.
 */
async function expectPhotoServed(request: APIRequestContext, url: string, headers?: Record<string, string>) {
  const redirect = await request.get(url, { maxRedirects: 0, headers });
  expect(redirect.status()).toBe(307);
  expect(redirect.headers()["cache-control"]).toContain("no-store");
  const signed = redirect.headers()["location"];
  expect(signed).toMatch(/\/storage\/v1\/object\/sign\/event-media\//);
  const file = await request.get(signed);
  expect(file.ok()).toBe(true);
  expect(file.headers()["content-type"]).toMatch(/^image\//);
}
/**
 * An <img> reports its blocked load as a console message when the browser
 * starts the request, and the message reaches the test a moment later. Wait
 * until every image on the given pages has finished (loaded or failed) and
 * the console messages before that point have been delivered, then drop the
 * local-image ones. Otherwise one that arrives after the drop fails the test
 * in the csp fixture's teardown. Bounded, because a lazy image below the
 * fold never starts loading.
 */
async function forgetLocalImageCsp(csp: { messages: { text: string }[] }, ...pages: Page[]) {
  for (const page of pages) {
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete), undefined, { timeout: 5_000 }).catch(() => {});
    await page.evaluate(() => undefined);
  }
  for (let i = csp.messages.length - 1; i >= 0; i--) {
    if (/img-src/.test(csp.messages[i].text) && /127\.0\.0\.1:54321|\/photo/.test(csp.messages[i].text)) csp.messages.splice(i, 1);
  }
}

/** The couple cookie is Secure, which the request API does not send over http: pass it by hand. */
async function coupleCookie(page: Page): Promise<Record<string, string>> {
  const cookies = await page.context().cookies();
  return { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
}

async function eventIdOf(coupleNames: string): Promise<string> {
  const { data } = await adminClient().from("events").select("id").eq("couple_names", coupleNames).single();
  return data!.id;
}

/** Adds an item through the "Додај точка" form (opened when the agenda is empty or closed). */
async function addItem(page: Page, title: string, opts: { audience?: "Само ресторан" | "Целодневна"; photo?: boolean } = {}) {
  const form = page.locator("form").filter({ has: page.getByLabel("Наслов") });
  if (!(await page.getByLabel("Наслов").isVisible())) await page.getByRole("button", { name: "Додај точка" }).click();
  await form.getByLabel("Наслов").fill(title);
  if (opts.audience) await form.getByLabel("Публика").selectOption({ label: opts.audience });
  if (opts.photo) await form.getByLabel("Фотографија (опционално)").setInputFiles(photoFile);
  await form.getByRole("button", { name: "Додади" }).click();
  await expect(page.locator(".agenda-row", { hasText: title })).toBeVisible();
  if (opts.photo) await expect(page.locator(".st-save")).toContainText("Зачувано");
}

const row = (page: Page, title: string) => page.locator(".agenda-row", { hasText: title });
const status = (page: Page) => page.locator(".st-save");

test("agenda: editing saves by itself (no Зачувај button) and survives a reload", async ({ page }) => {
  await setUpCouple(page);
  await page.goto("/couple/agenda");
  const title = `Церемонија ${uniqueId()}`;
  await addItem(page, title);

  await row(page, title).getByRole("button", { name: "Измени" }).click();
  await expect(page.getByRole("button", { name: "Зачувај", exact: true })).toHaveCount(0);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/api/couple/agenda/") && r.ok());
  await page.getByLabel("Измени наслов").fill(`${title} (изменето)`);
  await expect(status(page)).toContainText("Се зачувува");
  await saved;
  await expect(status(page)).toContainText("Зачувано");

  await page.reload();
  await expect(row(page, `${title} (изменето)`)).toBeVisible();
});

test("agenda: a photo is attached, previewed, survives a reload and is removed", async ({ page, csp }) => {
  await setUpCouple(page);
  await page.goto("/couple/agenda");
  const title = `Со фото ${uniqueId()}`;
  await addItem(page, title);

  await row(page, title).getByRole("button", { name: "Измени" }).click();
  await page.getByLabel("Измени фотографија").setInputFiles(photoFile);
  const preview = page.getByAltText("Фотографија на ставката");
  await expect(preview).toBeVisible();
  const src = (await preview.getAttribute("src"))!;
  expect(src).toMatch(/^\/api\/couple\/agenda\/[^/]+\/photo\?v=/);
  await expectPhotoServed(page.request, src, await coupleCookie(page));

  await page.reload();
  await row(page, title).getByRole("button", { name: "Измени" }).click();
  const again = page.getByAltText("Фотографија на ставката");
  await expect(again).toBeVisible();
  await expectPhotoServed(page.request, (await again.getAttribute("src"))!, await coupleCookie(page));

  await page.getByRole("button", { name: "Отстрани фотографија" }).click();
  await expect(page.getByAltText("Фотографија на ставката")).toHaveCount(0);
  await page.reload();
  await row(page, title).getByRole("button", { name: "Измени" }).click();
  await expect(page.getByAltText("Фотографија на ставката")).toHaveCount(0);
  await forgetLocalImageCsp(csp, page);
});

test("audience: restaurant-only guests and the shared link see only 'Само ресторан' items; photos follow", async ({ page, anonPage, csp }) => {
  const couple = await setUpCouple(page);
  const eventId = await eventIdOf(couple.coupleNames);
  const id = uniqueId();
  const open = `Ресторан ${id}`;
  const hidden = `Целодневна ${id}`;

  await page.goto("/couple/agenda");
  await addItem(page, open, { audience: "Само ресторан", photo: true });
  await addItem(page, hidden, { audience: "Целодневна", photo: true });

  const admin = adminClient();
  const { data: restaurantGuest } = await admin
    .from("event_guests")
    .insert({ event_id: eventId, full_name: `Само Ресторан ${id}`, party_size: 1, attendance: "restaurant_only" })
    .select("invite_token")
    .single();
  const { data: allDayGuest } = await admin
    .from("event_guests")
    .insert({ event_id: eventId, full_name: `Целодневен ${id}`, party_size: 1, attendance: "all_day" })
    .select("invite_token")
    .single();

  await page.goto("/couple/invitation");
  await page.getByRole("button", { name: "Генерирај линк" }).click();
  const inviteUrl = (await page.getByText(/\/invite\/[^/\s]+$/).textContent())!.trim();
  const slug = new URL(inviteUrl).pathname.split("/").pop()!;

  const { data: items } = await admin.from("event_agenda_items").select("id, title").eq("event_id", eventId);
  const openId = items!.find((i) => i.title === open)!.id;
  const hiddenId = items!.find((i) => i.title === hidden)!.id;
  const photoUrl = (itemId: string, token?: string) => `/api/invite/${slug}/agenda/${itemId}/photo${token ? `?g=${token}` : ""}`;

  // Restaurant-only guest: only the first item.
  await anonPage.goto(`/invite/${slug}?g=${restaurantGuest!.invite_token}`);
  await expect(anonPage.getByText(open).first()).toBeVisible();
  await expect(anonPage.getByText(hidden)).toHaveCount(0);
  await expect(anonPage.locator('img[src*="/agenda/"]')).toHaveCount(1);
  await expectPhotoServed(anonPage.request, photoUrl(openId, restaurantGuest!.invite_token));
  // The hidden item's photo is not served to this guest either.
  expect((await anonPage.request.get(photoUrl(hiddenId, restaurantGuest!.invite_token), { maxRedirects: 0 })).status()).toBe(404);

  // All-day guest: both, with both photos.
  await anonPage.goto(`/invite/${slug}?g=${allDayGuest!.invite_token}`);
  await expect(anonPage.getByText(open).first()).toBeVisible();
  await expect(anonPage.getByText(hidden).first()).toBeVisible();
  await expect(anonPage.locator('img[src*="/agenda/"]')).toHaveCount(2);
  await expectPhotoServed(anonPage.request, photoUrl(openId, allDayGuest!.invite_token));
  await expectPhotoServed(anonPage.request, photoUrl(hiddenId, allDayGuest!.invite_token));

  // Shared link (no ?g): only the restaurant item.
  await anonPage.goto(`/invite/${slug}`);
  await expect(anonPage.getByText(open).first()).toBeVisible();
  await expect(anonPage.getByText(hidden)).toHaveCount(0);
  await expect(anonPage.locator('img[src*="/agenda/"]')).toHaveCount(1);
  expect((await anonPage.request.get(photoUrl(hiddenId), { maxRedirects: 0 })).status()).toBe(404);
  await forgetLocalImageCsp(csp, page, anonPage);
});

test("stale: someone else changed the item — the typed text is kept, nothing is overwritten silently", async ({ page }) => {
  const couple = await setUpCouple(page);
  const eventId = await eventIdOf(couple.coupleNames);
  await page.goto("/couple/agenda");
  const title = `Заедничка ${uniqueId()}`;
  await addItem(page, title);
  const dbTitle = async () => {
    const { data } = await adminClient().from("event_agenda_items").select("title").eq("event_id", eventId).single();
    return data!.title as string;
  };

  await row(page, title).getByRole("button", { name: "Измени" }).click();
  // The other person saves first.
  await adminClient().from("event_agenda_items").update({ title: "Нивна верзија" }).eq("event_id", eventId);

  await page.getByLabel("Измени наслов").fill("Мој наслов");
  const alert = page.getByRole("alert").filter({ hasText: "Некој друг" });
  await expect(alert).toContainText("Некој друг го измени ова во меѓувреме");
  await expect(alert.getByRole("button", { name: "Задржи го моето" })).toBeVisible();
  await expect(alert.getByRole("button", { name: "Земи ја нивната" })).toBeVisible();
  await expect(status(page)).toContainText("Не е зачувано");
  await expect(page.getByLabel("Измени наслов")).toHaveValue("Мој наслов");
  // Nothing went over their version, however long we wait.
  await page.waitForTimeout(2000);
  expect(await dbTitle()).toBe("Нивна верзија");

  await alert.getByRole("button", { name: "Земи ја нивната" }).click();
  await expect(page.getByLabel("Измени наслов")).toHaveValue("Нивна верзија");
  expect(await dbTitle()).toBe("Нивна верзија");

  // Again, this time keeping mine.
  await adminClient().from("event_agenda_items").update({ title: "Нивна втора" }).eq("event_id", eventId);
  await page.getByLabel("Измени наслов").fill("Мој втор");
  await expect(page.getByRole("alert").filter({ hasText: "Некој друг" })).toBeVisible();
  await page.getByRole("button", { name: "Задржи го моето" }).click();
  await expect(status(page)).toContainText("Зачувано");
  expect(await dbTitle()).toBe("Мој втор");
});
