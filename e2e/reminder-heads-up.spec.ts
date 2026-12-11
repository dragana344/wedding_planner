import { test, expect } from "./fixtures";
import { adminClient, setUpCouple } from "./helpers";

// The couple's heads-up about the guests' automatic reminder. The wizard's
// events are 2+ months away, so each test seeds the event_reminders row
// directly (service role) instead of changing event_date (that fires the
// date-change trigger).

const DAY_MS = 24 * 60 * 60 * 1000;

/** "YYYY-MM-DD" on the Skopje clock. */
function skopjeDate(d: Date): string {
  return d.toLocaleDateString("sv-SE", { timeZone: "Europe/Skopje" });
}

async function eventIdOf(coupleNames: string): Promise<string> {
  const { data, error } = await adminClient().from("events").select("id").eq("couple_names", coupleNames).single();
  if (error || !data) throw new Error(`Event not found: ${error?.message}`);
  return data.id as string;
}

async function seed(eventId: string, sendAt: Date, status: "scheduled" | "cancelled", note: string | null = null) {
  const { error } = await adminClient()
    .from("event_reminders")
    .upsert(
      { event_id: eventId, send_at: sendAt.toISOString(), status, date_change_note: note, confirmed_send_at: null },
      { onConflict: "event_id" },
    );
  if (error) throw new Error(`Could not seed the reminder: ${error.message}`);
}

/** A reminder that already went out to `guests` people, after which the event date moved. */
async function seedResend(eventId: string, guests: number) {
  const admin = adminClient();
  const sentAt = new Date(Date.now() - 3 * DAY_MS).toISOString();
  const { error } = await admin.from("event_reminders").upsert(
    {
      event_id: eventId,
      send_at: sentAt,
      status: "cancelled",
      date_change_note: "moved_after_sent",
      confirmed_send_at: null,
      sent_at: sentAt,
      sent_count: guests,
    },
    { onConflict: "event_id" },
  );
  if (error) throw new Error(`Could not seed the reminder: ${error.message}`);
  const rows = Array.from({ length: guests }, (_, i) => ({
    event_id: eventId,
    full_name: `Гостин ${i + 1}`,
    party_size: 1,
    rsvp_status: "confirmed",
    email: `gostin${i + 1}-${eventId.slice(0, 8)}@example.com`,
    reminder_sent_at: sentAt,
  }));
  const { error: guestsError } = await admin.from("event_guests").insert(rows);
  if (guestsError) throw new Error(`Could not seed the guests: ${guestsError.message}`);
}

async function guestsReminded(eventId: string): Promise<(string | null)[]> {
  const { data, error } = await adminClient().from("event_guests").select("reminder_sent_at").eq("event_id", eventId);
  if (error || !data) throw new Error(`Guests not found: ${error?.message}`);
  return data.map((g) => g.reminder_sent_at as string | null);
}

async function readReminder(eventId: string) {
  const { data, error } = await adminClient()
    .from("event_reminders")
    .select("send_at, status, confirmed_send_at, date_change_note")
    .eq("event_id", eventId)
    .single();
  if (error || !data) throw new Error(`Reminder not found: ${error?.message}`);
  return data;
}

test.describe("reminder heads-up", () => {
  test("the couple sees the heads-up on home and in notifications", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    await seed(eventId, new Date(Date.now() + 2 * DAY_MS), "scheduled");

    await page.goto("/couple");
    const banner = page.getByRole("region", { name: "Потсетник до гостите" });
    await expect(banner).toBeVisible();
    await expect(banner.getByText(/Потсетникот до гостите се праќа на \d{2}\.\d{2}\.\d{4} во \d{2}:\d{2}/)).toBeVisible();
    // The e2e server has no mail configuration.
    await expect(banner.getByText(/Email сè уште не е вклучен/)).toBeVisible();

    await page.goto("/couple/notifications");
    await expect(page.getByText("Потсетници").first()).toBeVisible();
    const link = page.getByRole("link", { name: /Помести или исклучи/ });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", /\/couple\/guests#reminder/);
  });

  test("Помести saves the new time and the banner goes away", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    const sendAt = new Date(Date.now() + 2 * DAY_MS);
    await seed(eventId, sendAt, "scheduled");
    const newDate = skopjeDate(new Date(sendAt.getTime() + 2 * DAY_MS));

    await page.goto("/couple");
    const banner = page.getByRole("region", { name: "Потсетник до гостите" });
    await banner.getByRole("button", { name: "Помести" }).click();
    await banner.getByLabel("Датум на потсетникот").fill(newDate);
    await banner.getByRole("button", { name: "Зачувај" }).click();
    await expect(page.getByRole("region", { name: "Потсетник до гостите" })).toHaveCount(0);

    const row = await readReminder(eventId);
    expect(row.status).toBe("scheduled");
    expect(skopjeDate(new Date(row.send_at))).toBe(newDate);

    await page.goto("/couple/guests");
    await expect(page.getByLabel("Датум на потсетникот")).toHaveValue(newDate);
    await expect(page.getByLabel("Прати потсетник по email")).toBeChecked();
  });

  test("Исклучи праќање cancels the reminder", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    await seed(eventId, new Date(Date.now() + 2 * DAY_MS), "scheduled");

    await page.goto("/couple");
    await page.getByRole("button", { name: "Исклучи праќање" }).click();
    await expect(page.getByRole("region", { name: "Потсетник до гостите" })).toHaveCount(0);
    expect((await readReminder(eventId)).status).toBe("cancelled");

    await page.goto("/couple/guests");
    await expect(page.getByLabel("Прати потсетник по email")).not.toBeChecked();
  });

  test("Остави како што е confirms the current send time", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    await seed(eventId, new Date(Date.now() + 2 * DAY_MS), "scheduled");

    await page.goto("/couple");
    await page.getByRole("button", { name: "Остави како што е" }).click();
    await expect(page.getByRole("region", { name: "Потсетник до гостите" })).toHaveCount(0);

    const row = await readReminder(eventId);
    expect(row.status).toBe("scheduled");
    expect(row.confirmed_send_at).not.toBeNull();
    expect(new Date(row.confirmed_send_at!).getTime()).toBe(new Date(row.send_at).getTime());
  });

  test("a reminder held back by the date change waits for the couple's decision", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    await seed(eventId, new Date(Date.now() - DAY_MS), "cancelled", "too_close");

    await page.goto("/couple");
    const banner = page.getByRole("region", { name: "Потсетник до гостите" });
    await expect(banner.getByText("Потсетникот е на чекање — датумот на настанот е преблиску")).toBeVisible();
    await expect(banner.getByRole("button", { name: "Остави како што е" })).toHaveCount(0);

    await banner.getByRole("button", { name: "Остави исклучен" }).click();
    await expect(page.getByRole("region", { name: "Потсетник до гостите" })).toHaveCount(0);
    expect((await readReminder(eventId)).status).toBe("cancelled");
  });

  test("held: Прати сега queues the reminder for the next send", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    await seed(eventId, new Date(Date.now() - DAY_MS), "cancelled", "too_close");

    await page.goto("/couple");
    await page.getByRole("region", { name: "Потсетник до гостите" }).getByRole("button", { name: "Прати сега" }).click();
    await expect(page.getByRole("region", { name: "Потсетник до гостите" })).toHaveCount(0);

    const row = await readReminder(eventId);
    expect(row.status).toBe("scheduled");
    expect(new Date(row.send_at).getTime()).toBeLessThanOrEqual(Date.now());
    expect(row.date_change_note).toBeNull();
  });

  test("resend: the date changed after the reminder went out; Прати нов потсетник queues a new one", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    await seedResend(eventId, 3);
    expect((await guestsReminded(eventId)).every((t) => t !== null)).toBe(true);

    await page.goto("/couple");
    const banner = page.getByRole("region", { name: "Потсетник до гостите" });
    await expect(banner.getByText("Датумот е променет откако потсетникот беше испратен")).toBeVisible();
    await banner.getByRole("button", { name: "Прати нов потсетник" }).click();
    await expect(page.getByRole("region", { name: "Потсетник до гостите" })).toHaveCount(0);

    const row = await readReminder(eventId);
    expect(row.status).toBe("scheduled");
    expect(new Date(row.send_at).getTime()).toBeLessThanOrEqual(Date.now());
    expect(row.date_change_note).toBeNull();
    const reminded = await guestsReminded(eventId);
    expect(reminded).toHaveLength(3);
    expect(reminded.every((t) => t === null)).toBe(true);
  });

  test("resend: Не праќај leaves it cancelled without a note", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    await seedResend(eventId, 2);

    await page.goto("/couple");
    await page.getByRole("region", { name: "Потсетник до гостите" }).getByRole("button", { name: "Не праќај" }).click();
    await expect(page.getByRole("region", { name: "Потсетник до гостите" })).toHaveCount(0);

    const row = await readReminder(eventId);
    expect(row.status).toBe("cancelled");
    expect(row.date_change_note).toBeNull();
    expect((await guestsReminded(eventId)).every((t) => t !== null)).toBe(true);
  });

  test("resend/details: the reminder's details changed after sending; Прати нов потсетник queues a new one", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    const admin = adminClient();
    const sentAt = new Date(Date.now() - 3 * DAY_MS).toISOString();
    const { error } = await admin
      .from("event_reminders")
      .upsert({ event_id: eventId, send_at: sentAt, status: "sent", date_change_note: null, confirmed_send_at: null, sent_at: sentAt, sent_count: 3 }, { onConflict: "event_id" });
    if (error) throw new Error(`Could not seed the reminder: ${error.message}`);
    // Each guest was sent an older version of the reminder (a fingerprint that is not the current one).
    const rows = Array.from({ length: 3 }, (_, i) => ({
      event_id: eventId,
      full_name: `Гостин ${i + 1}`,
      party_size: 1,
      rsvp_status: "confirmed",
      email: `gostin${i + 1}-${eventId.slice(0, 8)}@example.com`,
      reminder_sent_at: sentAt,
      reminder_sent_for: "старо",
    }));
    const { error: guestsError } = await admin.from("event_guests").insert(rows);
    if (guestsError) throw new Error(`Could not seed the guests: ${guestsError.message}`);

    await page.goto("/couple");
    const banner = page.getByRole("region", { name: "Потсетник до гостите" });
    await expect(banner.getByText("Податоците во потсетникот се променети откако беше испратен")).toBeVisible();
    await expect(banner.getByText("Да им се прати нов потсетник со ажурираните податоци?")).toBeVisible();
    await banner.getByRole("button", { name: "Прати нов потсетник" }).click();
    await expect(page.getByRole("region", { name: "Потсетник до гостите" })).toHaveCount(0);

    const row = await readReminder(eventId);
    expect(row.status).toBe("scheduled");
    expect(new Date(row.send_at).getTime()).toBeLessThanOrEqual(Date.now());
  });

  test("a guest the reminder email did not reach is listed under Не пристигна до", async ({ page }) => {
    const couple = await setUpCouple(page);
    const eventId = await eventIdOf(couple.coupleNames);
    const { error } = await adminClient().from("event_guests").insert({
      event_id: eventId,
      full_name: "Гостин Без Пристигнат Мејл",
      party_size: 1,
      rsvp_status: "confirmed",
      email: "lose-adresa@example.com",
      reminder_failed_at: new Date().toISOString(),
    });
    if (error) throw new Error(`Could not seed the guest: ${error.message}`);

    await page.goto("/couple/guests");
    const list = page.getByRole("list", { name: "Не пристигна до" });
    await expect(list.getByText("Гостин Без Пристигнат Мејл")).toBeVisible();
    await expect(list.getByText("Email: lose-adresa@example.com")).toBeVisible();
    await expect(page.getByText(/Ќе се обидеме повторно при следното праќање/)).toBeVisible();
  });
});
