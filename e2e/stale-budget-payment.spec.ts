import { test, expect } from "./fixtures";
import { adminClient, setUpCouple, uniqueId } from "./helpers";

// Two organizers on one event: a payment changed by someone else in the
// meantime is not overwritten silently (group D decision 3, 0225).

test("stale: someone else changed the payment — their version is shown, the typed values are kept, nothing is overwritten", async ({ page }) => {
  const couple = await setUpCouple(page);
  const { data: event } = await adminClient().from("events").select("id").eq("couple_names", couple.coupleNames).single();
  const eventId = event!.id as string;
  await page.goto("/couple/budget");

  // A budget item, then a payment on it, both through the screen.
  const name = `Бенд ${uniqueId()}`;
  if (!(await page.getByLabel("Име на ставка").isVisible())) await page.getByRole("button", { name: "Прикажи ја формата за нова ставка" }).click();
  await page.getByLabel("Име на ставка").fill(name);
  await page.getByRole("button", { name: "Додади ставка", exact: true }).click();
  await page.getByRole("button", { name: `Плаќања за ${name}` }).click();
  const payments = page.getByRole("group", { name: `Плаќања за ${name}` });
  await payments.getByRole("button", { name: "Додади плаќање" }).first().click();
  await payments.getByLabel("Износ на плаќањето").fill("1000");
  await payments.getByLabel("Кој платил").fill("Ана");
  await payments.getByRole("button", { name: "Додади плаќање" }).last().click();
  await expect(payments.getByText("1.000 ден")).toBeVisible();

  const dbPayment = async () => {
    const { data } = await adminClient().from("event_budget_payments").select("amount, paid_by").eq("event_id", eventId).single();
    return data!;
  };

  // The edit form opens from the version loaded now; the other person saves first.
  await payments.getByRole("button", { name: /^Измени плаќање/ }).click();
  await adminClient().from("event_budget_payments").update({ amount: 2500, paid_by: "Нивно" }).eq("event_id", eventId);

  await payments.getByLabel("Износ на плаќањето").fill("1200");
  await payments.getByRole("button", { name: "Зачувај плаќање" }).click();

  const alert = page.getByRole("alert").filter({ hasText: "Некој друг" });
  await expect(alert).toContainText("Некој друг го измени ова во меѓувреме");
  await expect(alert).toContainText("Нивно");
  // What was typed is still in the form, and the database is theirs.
  await expect(payments.getByLabel("Износ на плаќањето")).toHaveValue("1200");
  expect(await dbPayment()).toMatchObject({ amount: 2500, paid_by: "Нивно" });

  // Saving again applies it on top of their version.
  await payments.getByRole("button", { name: "Зачувај плаќање" }).click();
  await expect(alert).toHaveCount(0);
  await expect(payments.getByText("1.200 ден")).toBeVisible();
  expect(await dbPayment()).toMatchObject({ amount: 1200 });
});
