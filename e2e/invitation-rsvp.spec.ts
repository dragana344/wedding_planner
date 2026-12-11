import { test, expect } from "./fixtures";
import { adminClient, setUpCouple, uniqueId } from "./helpers";

// Flow 4: the couple publishes the invitation link; a guest with no account
// opens it and answers the RSVP, and the answer reaches the couple's list.
test("public invitation loads and records an RSVP", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);

  await page.goto("/couple/invitation");
  await page.getByRole("button", { name: "Генерирај линк" }).click();
  const link = page.getByText(/\/invite\/[^/\s]+$/);
  await expect(link).toBeVisible();
  const inviteUrl = (await link.textContent())!.trim();
  const slug = new URL(inviteUrl).pathname.split("/").pop()!;
  expect(slug).toBeTruthy();

  // The venue linked two menus to the event, so a yes must say who eats what.
  const admin = adminClient();
  const { data: event } = await admin.from("events").select("id, venue_id").eq("couple_names", couple.coupleNames).single();
  const menuIds: string[] = [];
  for (const name of ["Месно мени", "Посно мени"]) {
    const { data: menu } = await admin.from("menu_templates").insert({ venue_id: event!.venue_id, name }).select("id").single();
    await admin.from("event_menu_templates").insert({ event_id: event!.id, menu_template_id: menu!.id });
    menuIds.push(menu!.id);
  }

  // An anonymous visitor (fresh browser context, no cookies).
  await anonPage.goto(`/invite/${slug}`);
  await expect(anonPage.getByText(couple.coupleNames).first()).toBeVisible();

  // Listed by the couple: only a listed name is applied by itself.
  const guestName = `RSVP Гостин ${uniqueId()}`;
  await admin.from("event_guests").insert({ event_id: event!.id, full_name: guestName });
  await anonPage.getByLabel("Име и презиме").fill(guestName);
  await anonPage.getByRole("button", { name: "Ќе присуствувам" }).click();
  await anonPage.getByLabel("Број на лица (со вас)").fill("2");
  await anonPage.getByLabel("Месно мени", { exact: true }).fill("1");
  await anonPage.getByRole("button", { name: "Испрати одговор" }).click();
  await expect(anonPage.getByText("Изберете мени за сите 2 лица.")).toBeVisible();
  await anonPage.getByLabel("Посно мени", { exact: true }).fill("1");
  // Every invitation asks about allergies, a wedding's too.
  await anonPage.getByLabel(/^Алергии или посебни барања/).fill("ореви");
  await anonPage.getByRole("button", { name: "Испрати одговор" }).click();
  await expect(anonPage.getByText("Го забележавме вашето доаѓање", { exact: false })).toBeVisible();

  // 0151: after answering, the guest can send the couple a greeting.
  await anonPage.getByLabel("Порака", { exact: true }).fill("Честито и среќен живот!");
  await anonPage.getByRole("button", { name: "Испрати честитка" }).click();
  await expect(anonPage.getByText("Ви благодариме! Вашата честитка е испратена.")).toBeVisible();

  // Recorded server-side...
  const { data: guest, error } = await admin
    .from("event_guests")
    .select("id, full_name, rsvp_status, party_size, allergies")
    .eq("full_name", guestName)
    .single();
  expect(error).toBeNull();
  expect(guest).toMatchObject({ rsvp_status: "confirmed", party_size: 2, allergies: "ореви" });
  const { data: counts } = await admin.from("event_guest_menu_counts").select("menu_template_id, count").eq("guest_id", guest!.id);
  expect(Object.fromEntries(counts!.map((c) => [c.menu_template_id, c.count]))).toEqual({ [menuIds[0]]: 1, [menuIds[1]]: 1 });

  // ...and visible to the couple as a confirmed guest.
  await page.goto("/couple/guests");
  await expect(page.getByRole("button", { name: `Детали за ${guestName}` })).toBeVisible();
  await expect(page.getByRole("combobox", { name: `Статус за ${guestName}` })).toHaveValue("confirmed");

  await page.goto("/couple/greetings");
  await expect(page.getByText("Честито и среќен живот!")).toBeVisible();
});

// A name that is not on the list never adds a guest: the answer waits under
// "Да се провери" until the organizers say who it is.
const NOT_LISTED = "Ова име не е на листата.";

/** The couple publishes the invitation; returns the event and its shared link's slug. */
async function invitedEvent(page: import("@playwright/test").Page, coupleNames: string): Promise<{ eventId: string; slug: string }> {
  await page.goto("/couple/invitation");
  await page.getByRole("button", { name: "Генерирај линк" }).click();
  const inviteUrl = (await page.getByText(/\/invite\/[^/\s]+$/).textContent())!.trim();
  const { data: event } = await adminClient().from("events").select("id").eq("couple_names", coupleNames).single();
  return { eventId: event!.id, slug: new URL(inviteUrl).pathname.split("/").pop()! };
}

async function answerSharedLink(guestPage: import("@playwright/test").Page, slug: string, name: string) {
  await guestPage.goto(`/invite/${slug}`);
  await guestPage.getByLabel("Име и презиме").fill(name);
  await guestPage.getByRole("button", { name: "Ќе присуствувам" }).click();
  await guestPage.getByRole("button", { name: "Испрати одговор" }).click();
  await expect(guestPage.getByText("Го забележавме вашето доаѓање", { exact: false })).toBeVisible();
}

test("an unlisted name on the shared link waits for the couple, who adds it as a new guest", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  const { eventId, slug } = await invitedEvent(page, couple.coupleNames);
  // One word per name, so nothing is suggested by a shared word.
  const name = `Непознат${uniqueId()}`;

  await answerSharedLink(anonPage, slug, name);
  const { data: before } = await adminClient().from("event_guests").select("id").eq("event_id", eventId);
  expect(before).toEqual([]);

  await page.goto("/couple/guests");
  await page.getByRole("button", { name: "Да се провери (1)" }).click();
  const card = page.locator(".ca-pending").filter({ hasText: name });
  await expect(card.getByText(NOT_LISTED, { exact: false })).toBeVisible();
  await card.getByRole("button", { name: "Нов гостин" }).click();
  await expect(page.getByText("нов гостин од линкот")).toBeVisible();
  await expect(card).toHaveCount(0);

  await page.getByRole("group", { name: "Прикажи", exact: true }).getByRole("button", { name: "Гости" }).click();
  await expect(page.getByRole("button", { name: `Детали за ${name}` })).toBeVisible();
  await expect(page.getByRole("combobox", { name: `Статус за ${name}` })).toHaveValue("confirmed");
});

test("the couple gives an unlisted name to a guest they had written differently", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  const { eventId, slug } = await invitedEvent(page, couple.coupleNames);
  const listed =`Александра${uniqueId()}`;
  const typed = `Сашка${uniqueId()}`;
  const { error } = await adminClient().from("event_guests").insert({ event_id: eventId, full_name: listed });
  expect(error).toBeNull();

  await answerSharedLink(anonPage, slug, typed);

  await page.goto("/couple/guests");
  await page.getByRole("button", { name: "Да се провери (1)" }).click();
  const card = page.locator(".ca-pending").filter({ hasText: typed });
  await expect(card.getByText(NOT_LISTED, { exact: false })).toBeVisible();
  await card.getByLabel(`Чиј е одговорот од ${typed}`).selectOption({ label: listed });
  await card.getByRole("button", { name: "Потврди" }).click();
  await expect(page.getByText(`Внесено име: ${typed}`)).toBeVisible();

  await page.getByRole("group", { name: "Прикажи", exact: true }).getByRole("button", { name: "Гости" }).click();
  await expect(page.getByRole("combobox", { name: `Статус за ${listed}` })).toHaveValue("confirmed");
  await expect(page.getByRole("button", { name: `Детали за ${typed}` })).toHaveCount(0);
});
