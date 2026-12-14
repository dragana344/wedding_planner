import { test, expect } from "./fixtures";
import { adminClient, setUpCouple, uniqueId, loginCouple } from "./helpers";

// Flow 3: the couple signs in and adds a guest, who then appears in the list.
test("couple logs in and adds a guest", async ({ page }) => {
  await setUpCouple(page);

  await page.goto("/couple/guests");
  const guestName = `Гостин ${uniqueId()}`;
  await page.getByLabel("Име и презиме").fill(guestName);
  await page.getByLabel("Телефон (по желба)").fill("070123456");
  await page.getByRole("button", { name: "Додади гостин" }).click();

  await expect(page.getByText(guestName, { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: `Статус за ${guestName}` })).toBeVisible();

  // Persisted, not just optimistic UI state.
  await page.reload();
  await expect(page.getByText(guestName, { exact: true })).toBeVisible();
});

// Shared side ("Заедничка") and a free-text group / family.
test.describe("shared side and groups", () => {
  async function addGuest(page: import("@playwright/test").Page, name: string, group: string) {
    const panel = page.getByRole("button", { name: "Нов гостин" });
    if ((await panel.getAttribute("aria-expanded")) === "false") await panel.click();
    await page.getByLabel("Име и презиме").fill(name);
    await page.getByLabel("Страна", { exact: true }).selectOption("shared");
    await page.getByLabel("Група / семејство (по желба)").fill(group);
    await page.getByRole("button", { name: "Додади гостин" }).click();
    await expect(page.getByRole("button", { name: `Детали за ${name}` })).toBeVisible();
  }

  test("shared guests in a group: tab, group filter, whole-group attendance, Excel export", async ({ page }) => {
    await setUpCouple(page);
    await page.goto("/couple/guests");

    const id = uniqueId();
    const group = `Семејство Петровски ${id}`;
    const first = `Заеднички Еден ${id}`;
    const second = `Заеднички Два ${id}`;
    const other = `Без Група ${id}`;
    await addGuest(page, first, group);
    await addGuest(page, second, group);
    // A guest outside the group, on a named side.
    await page.getByLabel("Име и презиме").fill(other);
    await page.getByLabel("Страна", { exact: true }).selectOption("bride");
    await page.getByLabel("Група / семејство (по желба)").fill("");
    await page.getByRole("button", { name: "Додади гостин" }).click();
    await expect(page.getByRole("button", { name: `Детали за ${other}` })).toBeVisible();

    // (a) persisted; the Заедничка tab shows the shared guests only.
    await page.reload();
    await expect(page.getByRole("button", { name: `Детали за ${first}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Детали за ${second}` })).toBeVisible();
    const tabs = page.getByRole("group", { name: "Прикажи страна" });
    await tabs.getByRole("button", { name: /^Заедничка/ }).click();
    await expect(page.getByRole("button", { name: `Детали за ${first}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Детали за ${second}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Детали за ${other}` })).toHaveCount(0);
    await tabs.getByRole("button", { name: /^Сите/ }).click();

    // (b) the group filter.
    await page.getByLabel("Филтер по група").selectOption(group);
    await expect(page.getByRole("button", { name: `Детали за ${first}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Детали за ${second}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Детали за ${other}` })).toHaveCount(0);

    // (c) the whole group to "само ресторан" (the default package has personal links).
    const bar = page.getByRole("group", { name: `Присуство за групата ${group}` });
    await expect(bar).toContainText("сите цел ден");
    await bar.getByRole("button", { name: "Цела група: само ресторан" }).click();
    await expect(bar).toContainText("сите само ресторан");
    await page.reload();
    await page.getByLabel("Филтер по група").selectOption(group);
    await expect(page.locator(".cg-manual", { hasText: "Само ресторан" })).toHaveCount(2);

    // (d) the Excel export of the group holds its name and the shared side, not the other guest.
    await page.getByText("Извоз", { exact: true }).click();
    await page.getByLabel("Кои гости да се извезат").selectOption({ label: `Група: ${group}` });
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Извези Excel" }).click()]);
    const { readFile } = await import("node:fs/promises");
    const bytes = await readFile((await download.path())!);
    expect(bytes.includes(Buffer.from(group, "utf8"))).toBe(true);
    expect(bytes.includes(Buffer.from("Заедничка", "utf8"))).toBe(true);
    expect(bytes.includes(Buffer.from(other, "utf8"))).toBe(false);
  });
});

// 0229: the shared side belongs to both organizers, each with their own login.
test("a shared guest is seen by the second organizer too", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  const id = uniqueId();
  const second = { username: `second-${id}`.slice(0, 40), password: `Second-pass-${id}` };
  const guestName = `Заеднички гостин ${id}`;

  await page.goto("/couple/guests");
  const added = await page.evaluate(async (full_name) => {
    const res = await fetch("/api/couple/guests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full_name, side: "shared" }),
    });
    return res.ok;
  }, guestName);
  expect(added).toBe(true);

  await page.goto("/couple/account");
  await page.locator("#org-full-name").fill(`Втор ${id}`);
  await page.locator("#org-email").fill(`${second.username}@example.com`);
  await page.locator("#org-party").selectOption({ label: "Младоженец" });
  await page.locator("#org-username").fill(second.username);
  await page.locator("#org-password").fill(second.password);
  await page.getByRole("button", { name: "Додади организатор" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Зачувајте ја лозинката" })).toBeVisible();

  await loginCouple(anonPage, { coupleNames: couple.coupleNames, ...second });
  await anonPage.goto("/couple/guests");
  await anonPage.getByRole("group", { name: "Прикажи страна" }).getByRole("button", { name: /Заедничка/ }).click();
  await expect(anonPage.getByText(guestName, { exact: true })).toBeVisible();
});

// The automatic menu numbers wait for a "yes" that is still to be checked.
test("a waiting yes holds the automatic numbers, and the couple is told", async ({ page }) => {
  const couple = await setUpCouple(page);
  const admin = adminClient();
  const { data: event } = await admin.from("events").select("id, venue_id").eq("couple_names", couple.coupleNames).single();
  const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  const longAgo = new Date(Date.now() - 100 * 86_400_000).toISOString();
  const moved = await admin.from("events").update({ event_date: soon, created_at: longAgo }).eq("id", event!.id);
  expect(moved.error).toBeNull();
  const menu = await admin.from("menu_templates").insert({ venue_id: event!.venue_id, name: "Класично" }).select("id").single();
  expect((await admin.from("event_menu_templates").insert({ event_id: event!.id, menu_template_id: menu.data!.id })).error).toBeNull();
  const answer = await admin.from("event_rsvp_answers").insert({
    event_id: event!.id, source: "shared", full_name: "Непознат Гостин", status: "confirmed", party_size: 4, match: "review", review_state: "pending",
  });
  expect(answer.error).toBeNull();

  await page.goto("/couple/notifications");
  await expect(page.getByText("Бројките за салата чекаат на вас")).toBeVisible();
  await expect(page.getByRole("link", { name: "Провери ги одговорите →" })).toHaveAttribute("href", "/couple/guests");
  await page.goto("/couple/guests");
  await expect(page.getByRole("note")).toContainText("1 одговор чека проверка и не е во бројките.");
});
