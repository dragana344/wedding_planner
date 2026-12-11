import { test, expect } from "./fixtures";
import { adminClient, setUpCouple } from "./helpers";

// "Someone else changed this" for the guest-count estimate on the couple's
// home page (migration 0225 stamps events.guest_count_updated_at).
// The contact-details editor (ContactInfoEditor) is not rendered on any page
// at the moment; its 409 is covered by tests/supabase/couple_change_writes.test.ts.

test("stale: the estimate was changed by someone else — typed number kept, nothing overwritten", async ({ page }) => {
  const couple = await setUpCouple(page);
  const { data: event } = await adminClient().from("events").select("id").eq("couple_names", couple.coupleNames).single();
  const eventId = event!.id as string;
  const dbEstimate = async () => {
    const { data } = await adminClient().from("events").select("guest_count_estimate").eq("id", eventId).single();
    return data!.guest_count_estimate as number | null;
  };
  await adminClient().from("events").update({ guest_count_estimate: 100 }).eq("id", eventId);

  await page.goto("/couple");
  await page.getByRole("button", { name: "Промени проценка на гости" }).click();
  // The other person (or the venue) saves first.
  await adminClient().from("events").update({ guest_count_estimate: 120 }).eq("id", eventId);

  await page.getByLabel("Проценка на бројот на гости").fill("150");
  await page.getByRole("button", { name: "Зачувај проценка" }).click();

  const alert = page.getByRole("alert").filter({ hasText: "Некој друг" });
  await expect(alert).toContainText("Некој друг го измени ова во меѓувреме");
  await expect(alert).toContainText("120");
  await expect(alert.getByRole("button", { name: "Задржи го моето" })).toBeVisible();
  await expect(alert.getByRole("button", { name: "Земи ја нивната" })).toBeVisible();
  await expect(page.getByLabel("Проценка на бројот на гости")).toHaveValue("150");
  expect(await dbEstimate()).toBe(120);

  await alert.getByRole("button", { name: "Земи ја нивната" }).click();
  await expect(page.getByText("Проценка: 120")).toBeVisible();
  expect(await dbEstimate()).toBe(120);

  // Again, this time keeping mine.
  await page.getByRole("button", { name: "Промени проценка на гости" }).click();
  await adminClient().from("events").update({ guest_count_estimate: 130 }).eq("id", eventId);
  await page.getByLabel("Проценка на бројот на гости").fill("160");
  await page.getByRole("button", { name: "Зачувај проценка" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Некој друг" })).toBeVisible();
  await page.getByRole("button", { name: "Задржи го моето" }).click();
  await expect(page.getByText("Проценка: 160")).toBeVisible();
  expect(await dbEstimate()).toBe(160);
});
