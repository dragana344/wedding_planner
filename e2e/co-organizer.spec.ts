import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { adminClient, createEventWithCouple, createVenueAndSignIn, elevateAsOwner, loginCouple, setUpCouple, uniqueId, openGuestRow } from "./helpers";

// ---------------------------------------------------------------------------
// 0217: two equal organizers, each with their OWN login.

type OrgInput = { name: string; username: string; password: string; email?: string; phone?: string; party?: "Невеста" | "Младоженец" };

/** Adds an organizer through the "Организатори" section of /couple/account. */
async function addOrganizerViaUi(page: Page, o: OrgInput) {
  await page.goto("/couple/account");
  await page.locator("#org-full-name").fill(o.name);
  await page.locator("#org-email").fill(o.email ?? `${o.username}@example.com`);
  if (o.party) await page.locator("#org-party").selectOption({ label: o.party });
  if (o.phone) await page.locator("#org-phone").fill(o.phone);
  await page.locator("#org-username").fill(o.username);
  await page.locator("#org-password").fill(o.password);
  await page.getByRole("button", { name: "Додади организатор" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Зачувајте ја лозинката" })).toBeVisible();
}

async function eventIdOf(coupleNames: string): Promise<string> {
  const { data } = await adminClient().from("events").select("id").eq("couple_names", coupleNames).single();
  return data!.id;
}
/** The wizard makes the event's first organizer (the one setUpCouple signs in as). */
async function wizardOrganizer(eventId: string): Promise<{ full_name: string; email: string }> {
  const { data } = await adminClient().from("event_co_organizers").select("full_name, email").eq("event_id", eventId).eq("access", "full").single();
  return data as { full_name: string; email: string };
}
const rowOf = (page: Page, title: string) => page.locator(".agenda-row", { hasText: title });

test("a wizard event has the first organizer's login (the throwaway shared login is retired)", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page); // signs in with the FIRST organizer created by the wizard
  const eventId = await eventIdOf(couple.coupleNames);
  const { data: cred } = await adminClient().from("event_credentials").select("retired_at").eq("event_id", eventId).single();
  expect(cred!.retired_at).not.toBeNull();
  const { data: orgs } = await adminClient().from("event_co_organizers").select("full_name, email, access").eq("event_id", eventId);
  expect(orgs).toHaveLength(1);
  expect(orgs![0]).toMatchObject({ access: "full" });
  await page.goto("/couple/account");
  await expect(page.locator("#organizers")).toContainText("Може да има еден или двајца организатори");
  await expect(page.locator("#org-username")).toBeVisible(); // a second one can still be added
  void anonPage;
});

test("the wizard creates one organizer with an optional second: bride and groom for a wedding", async ({ page, anonPage }) => {
  const account = await createVenueAndSignIn(page);
  const id = uniqueId();
  const groom = { name: `Марко ${id}`, email: `groom-${id}@example.com`, username: `wiz-groom-${id}`.slice(0, 40), password: `Groom-pass-${id}` };
  const couple = await createEventWithCouple(page, account, [], undefined, groom);
  const eventId = await eventIdOf(couple.coupleNames);
  const { data: orgs } = await adminClient().from("event_co_organizers").select("full_name, party, access, username").eq("event_id", eventId).order("party");
  expect(orgs!.map((o) => [o.party, o.access])).toEqual([["bride", "full"], ["groom", "full"]]);
  const { data: cred } = await adminClient().from("event_credentials").select("retired_at").eq("event_id", eventId).single();
  expect(cred!.retired_at).not.toBeNull();

  // Both sign in with their own login; the account page shows the two labelled roles and no add form.
  await page.context().clearCookies();
  await loginCouple(page, couple);
  await loginCouple(anonPage, { coupleNames: couple.coupleNames, username: groom.username, password: groom.password });
  for (const p of [page, anonPage]) {
    await p.goto("/couple/account");
    await expect(p.locator("#organizers")).toContainText("Невеста");
    await expect(p.locator("#organizers")).toContainText("Младоженец");
    await expect(p.locator("#org-username")).toHaveCount(0);
  }
  await expect(anonPage.getByText(`Организатор: ${groom.name} (Младоженец)`)).toBeVisible();
});

test("an event from before: the old shared login works until the venue retires it", async ({ page, anonPage }) => {
  const account = await createVenueAndSignIn(page);
  const db = adminClient();
  const id = uniqueId();
  const { data: venue } = await db.from("venues").select("id").eq("name", account.venueName).single();
  const coupleNames = `Стар пар ${id}`;
  const { data: event, error } = await db.from("events").insert({ venue_id: venue!.id, couple_names: coupleNames, event_date: "2030-05-05", event_type: "wedding" }).select("id").single();
  expect(error).toBeNull();
  const shared = { coupleNames, username: `old-${id}`.slice(0, 40), password: `Old-pass-${id}` };
  expect((await db.rpc("create_event_credentials", { p_event_id: event!.id, p_username: shared.username, p_password: shared.password })).error).toBeNull();

  // The old login still works.
  await loginCouple(anonPage, shared);

  // The venue manager adds the first organizer, then retires the shared login.
  await page.goto("/venue/events");
  await elevateAsOwner(page, account);
  await page.getByRole("searchbox", { name: "Пребарај настан" }).fill(coupleNames);
  await page.getByRole("button", { name: `Отвори ${coupleNames}` }).click();
  const panel = page.locator("fieldset", { hasText: "Организатори на младенците" });
  await expect(panel).toContainText(`Заедничка најава: ${shared.username} (активна)`);
  await expect(panel.getByRole("button", { name: "Исклучи заедничка најава" })).toBeDisabled();
  await expect(panel).toContainText("Прво додадете организатор.");
  const org = { username: `org-${id}`.slice(0, 40), password: `Org-pass-${id}` };
  await panel.getByLabel("Име и презиме").fill("Нова Невеста");
  await panel.getByLabel("Е-пошта").fill(`nova-${id}@example.com`);
  await panel.getByLabel("Улога").selectOption({ label: "Невеста" });
  await panel.getByLabel("Корисничко име").fill(org.username);
  await panel.getByLabel("Лозинка").fill(org.password);
  await panel.getByRole("button", { name: "Додади организатор" }).click();
  await expect(panel).toContainText("Нова Невеста");
  page.once("dialog", (d) => d.accept());
  await panel.getByRole("button", { name: "Исклучи заедничка најава" }).click();
  await expect(panel).toContainText("(исклучена)");

  // The shared login is refused now and its open session is gone; the organizer signs in.
  await anonPage.goto("/couple/guests");
  await expect(anonPage).toHaveURL(/\/couple\/login/);
  await anonPage.getByLabel("Корисничко име").fill(shared.username);
  await anonPage.getByLabel("Лозинка").fill(shared.password);
  await anonPage.getByRole("button", { name: "Најави се" }).click();
  await expect(anonPage.getByText(/Неточно корисничко име или лозинка/)).toBeVisible();
  await loginCouple(anonPage, { coupleNames, username: org.username, password: org.password });

  // Venue brings it back (the venue's call).
  page.once("dialog", (d) => d.accept());
  await panel.getByRole("button", { name: "Вклучи ја пак" }).click();
  await expect(panel).toContainText("(активна)");
});

test("two organizers: own logins, equal rights over both sides, the shared login still works", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  const eventId = await eventIdOf(couple.coupleNames);
  await adminClient()
    .from("event_guests")
    .insert([
      { event_id: eventId, full_name: "Гостин Невеста", side: "bride" },
      { event_id: eventId, full_name: "Гостин Младоженец", side: "groom" },
    ]);

  const id = uniqueId();
  // The wizard made Ана (the first organizer, signed in now). She marks her role, then adds Марко.
  const first = await wizardOrganizer(eventId);
  const ana: OrgInput = { name: first.full_name, username: couple.username, password: couple.password, email: first.email };
  const marko: OrgInput = { name: `Марко ${id}`, username: `org-marko-${id}`.slice(0, 40), password: `Marko-pass-${id}`, party: "Младоженец" };
  await page.goto("/couple/account");
  await page.locator("#my-party").selectOption({ label: "Невеста" });
  await page.getByRole("button", { name: "Зачувај ги податоците" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Податоците се зачувани." })).toBeVisible();
  await addOrganizerViaUi(page, marko);

  // Two is the limit: the form is gone, and the couple has no remove / reset buttons.
  await page.goto("/couple/account");
  await expect(page.locator("#org-username")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Додади организатор" })).toHaveCount(0);
  await expect(page.locator("#organizers").getByRole("button", { name: /Отстрани|Нова лозинка/ })).toHaveCount(0);
  await expect(page.locator("#organizers")).toContainText(ana.name);
  await expect(page.locator("#organizers")).toContainText(marko.name);
  // For a wedding the two are labelled bride and groom (a label only: the rights are equal).
  await expect(page.locator("#organizers")).toContainText("Невеста");
  await expect(page.locator("#organizers")).toContainText("Младоженец");

  // The database holds two full organizers with details; a third is refused there too.
  const { data: rows } = await adminClient().from("event_co_organizers").select("id, full_name, email, phone, access, side, party").eq("event_id", eventId).eq("access", "full");
  expect(rows).toHaveLength(2);
  expect(rows!.find((r) => r.full_name === ana.name)).toMatchObject({ email: first.email, phone: null, side: null, party: "bride" });
  const third = await adminClient().rpc("create_event_organizer", { p_event_id: eventId, p_full_name: "Трета", p_email: "o@example.com", p_party: "", p_phone: "", p_username: `org-third-${id}`.slice(0, 40), p_password: "third-password-1" });
  expect(third.error?.message).toContain("Најмногу двајца");

  // Each organizer signs in from their own browser.
  await page.context().clearCookies();
  await loginCouple(page, { coupleNames: couple.coupleNames, username: ana.username, password: ana.password });
  await loginCouple(anonPage, { coupleNames: couple.coupleNames, username: marko.username, password: marko.password });

  // Same rights: both see every guest and can send for BOTH sides, with no "own side only" note.
  for (const p of [page, anonPage]) {
    await p.goto("/couple/guests");
    await expect(p.getByText("Гостин Невеста", { exact: true })).toBeVisible();
    for (const name of ["Гостин Младоженец", "Гостин Невеста"]) {
      await openGuestRow(p, name);
      await expect(p.getByRole("button", { name: `Прати покана на ${name}` })).toBeVisible();
    }
  }
  await page.goto("/couple/account");
  await expect(page.getByText(`Организатор: ${ana.name} (Невеста)`)).toBeVisible();

  // Audit: a change is recorded under the organizer's own name, not "Младенците".
  const changed = await page.evaluate(async () => {
    const res = await fetch("/api/couple/guest-count", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guest_count_estimate: 123 }) });
    return res.status;
  });
  expect(changed).toBe(200);
  await expect
    .poll(async () => {
      const { data } = await adminClient().from("event_changes").select("changed_by").eq("event_id", eventId);
      return (data ?? []).map((r) => r.changed_by);
    })
    .toContain(ana.name);

  // An organizer cannot remove or reset the other one: that is the venue's, and its routes refuse a couple session.
  const markoId = rows!.find((r) => r.full_name === marko.name)!.id;
  const markoRow = async () => (await adminClient().from("event_co_organizers").select("password_hash").eq("id", markoId)).data;
  const before = await markoRow();
  expect(before).toHaveLength(1);
  const attempt = await page.evaluate(async (url) => {
    const del = await fetch(url, { method: "DELETE" });
    const reset = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "hijacked-password-1" }) });
    return [del.status, reset.status];
  }, `/api/venue/events/${eventId}/organizers/${markoId}`);
  expect(attempt).toEqual([401, 401]);
  expect(await markoRow()).toEqual(before);

  // Ana changes only her own contact details.
  await page.goto("/couple/account");
  await page.locator("#my-phone").fill("071 999 000");
  await page.getByRole("button", { name: "Зачувај ги податоците" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Податоците се зачувани." })).toBeVisible();
  const { data: after } = await adminClient().from("event_co_organizers").select("full_name, phone").eq("event_id", eventId).eq("access", "full");
  expect(after!.find((r) => r.full_name === ana.name)!.phone).toBe("071 999 000");
  expect(after!.find((r) => r.full_name === marko.name)!.phone).toBeNull();

});

test("two organizers edit the same agenda item at once: the second is told, keeps their text, overwrites nothing", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  const eventId = await eventIdOf(couple.coupleNames);
  const id = uniqueId();
  const first = await wizardOrganizer(eventId);
  const ana: OrgInput = { name: first.full_name, username: couple.username, password: couple.password };
  const marko: OrgInput = { name: `Марко ${id}`, username: `org-m-${id}`.slice(0, 40), password: `Marko-pass-${id}` };
  await addOrganizerViaUi(page, marko);
  await page.context().clearCookies();
  await loginCouple(page, { coupleNames: couple.coupleNames, username: ana.username, password: ana.password });
  await loginCouple(anonPage, { coupleNames: couple.coupleNames, username: marko.username, password: marko.password });

  // Ана adds the item.
  const title = `Заедничка ${id}`;
  await page.goto("/couple/agenda");
  if (!(await page.getByLabel("Наслов").isVisible())) await page.getByRole("button", { name: "Додај точка" }).click();
  const form = page.locator("form").filter({ has: page.getByLabel("Наслов") });
  await form.getByLabel("Наслов").fill(title);
  await form.getByRole("button", { name: "Додади" }).click();
  await expect(rowOf(page, title)).toBeVisible();

  // Марко opens it for editing, and only then Ана saves a new title.
  await anonPage.goto("/couple/agenda");
  await rowOf(anonPage, title).getByRole("button", { name: "Измени" }).click();
  await rowOf(page, title).getByRole("button", { name: "Измени" }).click();
  await page.getByLabel("Измени наслов").fill("Анина верзија");
  await expect(page.locator(".st-save")).toContainText("Зачувано");
  const dbTitle = async () => {
    const { data } = await adminClient().from("event_agenda_items").select("title").eq("event_id", eventId).single();
    return data!.title as string;
  };
  expect(await dbTitle()).toBe("Анина верзија");

  // Марко types on top of the old version: told, text kept, nothing overwritten.
  await anonPage.getByLabel("Измени наслов").fill("Маркова верзија");
  const alert = anonPage.getByRole("alert").filter({ hasText: "Некој друг" });
  await expect(alert).toContainText("Некој друг го измени ова во меѓувреме");
  await expect(anonPage.getByLabel("Измени наслов")).toHaveValue("Маркова верзија");
  await expect(anonPage.locator(".st-save")).toContainText("Не е зачувано");
  await anonPage.waitForTimeout(2000);
  expect(await dbTitle()).toBe("Анина верзија");

  // Taking hers shows her version; keeping his saves his.
  await alert.getByRole("button", { name: "Земи ја нивната" }).click();
  await expect(anonPage.getByLabel("Измени наслов")).toHaveValue("Анина верзија");
  await anonPage.getByLabel("Измени наслов").fill("Маркова втора");
  await expect(anonPage.locator(".st-save")).toContainText("Зачувано");
  expect(await dbTitle()).toBe("Маркова втора");
});

test("an organizer's own password change signs out only their other devices; the venue resets a lost one", async ({ page, anonPage }) => {
  const account = await createVenueAndSignIn(page);
  const couple = await createEventWithCouple(page, account);
  const eventId = await eventIdOf(couple.coupleNames);
  const id = uniqueId();
  const db = adminClient();
  const make = async (n: string, name: string) => {
    const { error } = await db.rpc("create_event_organizer", { p_event_id: eventId, p_full_name: name, p_email: "o@example.com", p_party: "", p_phone: "", p_username: `org-${n}-${id}`.slice(0, 40), p_password: `Pass-${n}-${id}` });
    expect(error).toBeNull();
    return { username: `org-${n}-${id}`.slice(0, 40), password: `Pass-${n}-${id}`, name };
  };
  const first = await wizardOrganizer(eventId);
  const ana = { username: couple.username, password: couple.password, name: first.full_name };
  const marko = await make("m", `Марко ${id}`);

  // Марко is signed in (second browser); Ана changes her password in hers.
  await loginCouple(anonPage, { coupleNames: couple.coupleNames, username: marko.username, password: marko.password });
  const other = await anonPage.context().browser()!.newContext();
  const anaPage = await other.newPage();
  await loginCouple(anaPage, { coupleNames: couple.coupleNames, username: ana.username, password: ana.password });
  await anaPage.goto("/couple/account");
  await anaPage.locator("#account-current-password").fill(ana.password);
  await anaPage.locator("#account-new-password").fill(`New-${ana.password}`);
  await anaPage.locator("#account-repeat-password").fill(`New-${ana.password}`);
  await anaPage.getByRole("button", { name: "Смени лозинка" }).click();
  await expect(anaPage.getByRole("status").filter({ hasText: "Лозинката е сменета" })).toBeVisible();
  await anonPage.goto("/couple/guests");
  await expect(anonPage).toHaveURL(/\/couple\/guests/); // Марко stays signed in

  // The venue manager lists the organizers and resets Марко's password; his session ends.
  await page.goto("/venue/events");
  await elevateAsOwner(page, account);
  await page.getByRole("searchbox", { name: "Пребарај настан" }).fill(couple.coupleNames);
  await page.getByRole("button", { name: `Отвори ${couple.coupleNames}` }).click();
  const panel = page.locator("fieldset", { hasText: "Организатори на младенците" });
  await expect(panel).toContainText(ana.name);
  await expect(panel).toContainText(marko.name);
  page.once("dialog", (d) => d.accept());
  await panel.locator("div", { hasText: marko.name }).getByRole("button", { name: "Нова лозинка" }).last().click();
  const shown = await panel.getByText(/Нова лозинка \(се прикажува само еднаш\): /).innerText();
  const fresh = shown.split(": ").pop()!.trim();
  expect(fresh.length).toBeGreaterThanOrEqual(10);

  await anonPage.goto("/couple/guests");
  await expect(anonPage).toHaveURL(/\/couple\/login/);
  await loginCouple(anonPage, { coupleNames: couple.coupleNames, username: marko.username, password: fresh });
  // The audit row holds ids only.
  const { data: audit } = await db.from("audit_log").select("action, details").eq("event_id", eventId);
  expect((audit ?? []).map((r) => r.action)).toContain("couple_organizer_password_reset");
  expect(JSON.stringify(audit)).not.toContain(marko.name);
  await other.close();
});
