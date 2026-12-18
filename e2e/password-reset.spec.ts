import { test, expect } from "./fixtures";
import { ADMIN_BASE, adminClient, createVenueAndSignIn, uniqueId } from "./helpers";

// Local Supabase delivers auth email to Mailpit (`supabase status` → MAILPIT_URL).
const MAILPIT_URL = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

type MailpitSearch = { messages_count: number; messages: { Subject: string; To: { Address: string }[] }[] };

async function mailsTo(address: string): Promise<MailpitSearch["messages"]> {
  const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`);
  if (!res.ok) throw new Error(`Mailpit search failed: ${res.status}`);
  const body = (await res.json()) as MailpitSearch;
  return body.messages ?? [];
}

// Flow 5: "Заборавена лозинка?" on /login sends a reset email.
test("password-reset request sends the reset email", async ({ page }) => {
  const email = `e2e-reset-${uniqueId()}@example.com`;
  const { error } = await adminClient().auth.admin.createUser({
    email,
    password: `Reset-pw-${uniqueId()}`,
    email_confirm: true,
  });
  expect(error).toBeNull();
  expect(await mailsTo(email)).toHaveLength(0);

  await page.goto("/login");
  await page.getByRole("button", { name: "Заборавена лозинка?" }).click();
  await expect(page.getByRole("heading", { name: "Ресетирај лозинка" })).toBeVisible();
  await page.getByLabel("Е-пошта").fill(email);
  await page.getByRole("button", { name: "Испрати линк за ресетирање" }).click();
  await expect(page.locator(".auth-status")).toBeVisible();
  await expect(page.locator(".auth-error")).toHaveCount(0);

  await expect.poll(async () => (await mailsTo(email)).length, { timeout: 20_000 }).toBe(1);
});

// T0.3: the venue's login is shared, so being signed in is not enough here.
test("an employee signed in with the shared password gets no new-password form", async ({ page }) => {
  await createVenueAndSignIn(page);
  await page.goto("/reset-password");
  await expect(page.locator(".auth-error")).toContainText("само преку линкот од е-пошта");
  await expect(page.getByLabel("Нова лозинка")).toHaveCount(0);
});

// T0.4: the link is finished on the admin's own host, where its cookies are.
test("an admin resets the password on the admin host", async ({ page }) => {
  const email = `e2e-admin-reset-${uniqueId()}@example.com`;
  const db = adminClient();
  const { data: created, error } = await db.auth.admin.createUser({
    email,
    password: `Reset-pw-${uniqueId()}`,
    email_confirm: true,
    app_metadata: { role: "platform_admin" },
  });
  if (error) throw error;
  try {
    const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: "recovery", email });
    if (linkError) throw linkError;
    await page.goto(`${ADMIN_BASE}/auth/confirm?token_hash=${link.properties.hashed_token}&type=recovery`);
    await page.getByLabel("Нова лозинка").fill(`Novo-pw-${uniqueId()}`);
    await page.getByRole("button", { name: "Зачувај лозинка" }).click();
    // Signed in, with the authenticator app still to set up.
    await page.waitForURL((url) => url.host.startsWith("admin.") && url.pathname === "/admin/two-factor", { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Двостепена најава" })).toBeVisible();
  } finally {
    await db.auth.admin.deleteUser(created.user.id);
  }
});
