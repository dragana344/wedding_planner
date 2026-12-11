import { test, expect } from "./fixtures";
import { adminClient, setUpCouple, uniqueId } from "./helpers";

// Group D decision 3 for the checklist: two organizers editing the same task.
// A save over a newer version is refused (409) and the screen shows the other
// person's version next to the typed text; nothing is overwritten silently.

async function eventIdOf(coupleNames: string): Promise<string> {
  const { data } = await adminClient().from("events").select("id").eq("couple_names", coupleNames).single();
  return data!.id as string;
}

test("stale: someone else changed the task - the typed text is kept, nothing is overwritten silently", async ({ page }) => {
  const couple = await setUpCouple(page);
  const eventId = await eventIdOf(couple.coupleNames);
  await page.goto("/couple/checklist");
  const title = `Заедничка задача ${uniqueId()}`;
  const addForm = page.locator("form.ck-add-form");
  if (!(await addForm.isVisible())) await page.locator("button.ck-add-toggle").click();
  await addForm.getByLabel("Наслов на задачата").fill(title);
  await addForm.getByRole("button", { name: "Додај задача" }).click();
  await expect(page.getByText(title, { exact: true })).toBeVisible();

  const dbTitle = async () => {
    const { data } = await adminClient().from("event_checklist_items").select("title").eq("event_id", eventId).eq("title", title).maybeSingle();
    return data?.title as string | undefined;
  };
  const { data: created } = await adminClient().from("event_checklist_items").select("id").eq("event_id", eventId).eq("title", title).single();
  const itemId = created!.id as string;
  const titleNow = async () => {
    const { data } = await adminClient().from("event_checklist_items").select("title").eq("id", itemId).single();
    return data!.title as string;
  };
  expect(await dbTitle()).toBe(title);

  await page.getByRole("button", { name: `Измени ${title}` }).click();
  const editRow = page.locator("li.ck-row-edit");
  // The other person saves first.
  await adminClient().from("event_checklist_items").update({ title: "Нивна верзија" }).eq("id", itemId);

  await editRow.getByLabel("Наслов на задачата").fill("Мој наслов");
  await editRow.getByRole("button", { name: "Зачувај", exact: true }).click();
  const alert = page.getByRole("alert").filter({ hasText: "Некој друг" });
  await expect(alert).toContainText("Некој друг го измени ова во меѓувреме");
  await expect(alert).toContainText("Нивна верзија");
  await expect(alert.getByRole("button", { name: "Задржи го моето" })).toBeVisible();
  await expect(alert.getByRole("button", { name: "Земи ја нивната" })).toBeVisible();
  await expect(editRow.getByLabel("Наслов на задачата")).toHaveValue("Мој наслов");
  expect(await titleNow()).toBe("Нивна верзија");

  await alert.getByRole("button", { name: "Земи ја нивната" }).click();
  await expect(editRow.getByLabel("Наслов на задачата")).toHaveValue("Нивна верзија");
  expect(await titleNow()).toBe("Нивна верзија");

  // Again, this time keeping mine.
  await adminClient().from("event_checklist_items").update({ title: "Нивна втора" }).eq("id", itemId);
  await editRow.getByLabel("Наслов на задачата").fill("Мој втор");
  await editRow.getByRole("button", { name: "Зачувај", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Некој друг" })).toBeVisible();
  await page.getByRole("button", { name: "Задржи го моето" }).click();
  await expect(page.getByText("Мој втор", { exact: true })).toBeVisible();
  expect(await titleNow()).toBe("Мој втор");
});
