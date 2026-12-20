import { createHmac, randomBytes } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, type Locator, type Page } from "@playwright/test";
import { LEGAL_VERSION } from "../lib/legal/facts";
import { countOf } from "../lib/plural";

// Shared steps for the smoke tests. Every test creates its own uniquely named
// venue/event/guest data, so tests are independent and the suite can be re-run
// against the same local database without a reset.

export function uniqueId(): string {
  return `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
}

/** Service-role client for the LOCAL Supabase (playwright.config.ts refuses anything else). */
export function adminClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** A date well in the future (YYYY-MM-DD), spread out so parallel runs don't share a day. */
export function futureDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 120 + Math.floor(Math.random() * 600));
  return d.toISOString().slice(0, 10);
}

/** Picks a future date on the event-wizard's date-step calendar (0144 —
 * it dropped the native input for a calendar-only picker): day 1 two months
 * ahead — always at least a month away, so the guests' RSVP deadline (0180:
 * 15 days before the event by default) is still open whatever day "today"
 * is. Day 1 of NEXT month can be under 15 days away late in a month, which
 * closed the RSVP form. Called while that step is showing. */
export async function pickFutureCalendarDate(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Следен месец" }).click();
  await page.getByRole("button", { name: "Следен месец" }).click();
  await page.getByRole("button", { name: "1", exact: true }).click();
}

export type VenueAccount = {
  venueName: string;
  email: string;
  password: string;
  /** The owner's manager-login name/password (venue-manager-staff-login spec) — needed by elevateAsOwner. */
  ownerName: string;
  ownerPassword: string;
};

/**
 * Flow 1: a venue the team opened (public signup is closed; production uses
 * the admin's "Нов локал", same service-role calls), then its owner signs in
 * at /login. The first-login steps (own password, Terms) are skipped here —
 * the password is the test's own and the Terms are recorded as accepted;
 * e2e/venue-onboarding.spec.ts walks through them. Resolves once the venue
 * dashboard has loaded.
 */
export async function createVenueAndSignIn(page: Page): Promise<VenueAccount> {
  const account = await createVenueAccount({ termsAccepted: true });
  await signInVenue(page, account);
  await page.waitForURL((url) => url.pathname === "/venue", { timeout: 30_000 });
  // The page title, not a dashboard card: some cards are hidden on phones.
  await expect(page.getByRole("heading", { level: 1, name: "Контролна табла" })).toBeVisible();
  return account;
}

export async function signInVenue(page: Page, account: { email: string; password: string }): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Е-пошта").fill(account.email);
  await page.getByLabel("Лозинка").fill(account.password);
  await page.getByRole("button", { name: "Најави се" }).click();
}

/** The Auth user + venue + owner, as venueActionCore.create makes them. */
export async function createVenueAccount(opts: { termsAccepted: boolean; mustChangePassword?: boolean }): Promise<VenueAccount> {
  const id = uniqueId();
  const account = {
    venueName: `E2E Локал ${id}`,
    email: `e2e-venue-${id}@example.com`,
    password: `E2e-pass-${id}`,
    ownerName: `Сопственик ${id}`,
    ownerPassword: `Owner-pass-${id}`,
  };
  const db = adminClient();
  const { data: created, error: createError } = await db.auth.admin.createUser({
    email: account.email,
    password: account.password,
    email_confirm: true,
    app_metadata: opts.mustChangePassword ? { must_change_password: true } : undefined,
  });
  if (createError || !created.user) throw createError ?? new Error("Failed to create the E2E venue user.");
  const { data: venueId, error: venueError } = await db.rpc("provision_venue", {
    p_user_id: created.user.id,
    p_venue_name: account.venueName,
    p_owner_name: account.ownerName,
    p_owner_password: account.ownerPassword,
    p_address: null,
    p_room_names: [],
  });
  if (venueError) throw venueError;
  if (opts.termsAccepted) {
    const { error } = await db
      .from("venues")
      .update({ terms_version: LEGAL_VERSION, terms_accepted_at: new Date().toISOString() })
      .eq("id", venueId as string);
    if (error) throw error;
  }
  return account;
}

/**
 * Elevates the currently loaded venue page's session to manager (as the
 * owner), via the account menu — the UI path, same as a real manager would
 * use. Must be called on a page already loaded in the venue panel (not
 * followed by page.goto, which is a real browser navigation that drops the
 * elevation held only in React state — use a client-side <Link> click after
 * this instead, same as the rest of the panel's own navigation).
 */
export async function elevateAsOwner(page: Page, account: VenueAccount): Promise<void> {
  await page.getByRole("button", { name: account.venueName }).click();
  const signIn = page.getByRole("menuitem", { name: "Најави се како менаџер" });
  const signedIn = page.getByRole("menuitem", { name: "Одјави се од менаџер" });
  await expect(signIn.or(signedIn)).toBeVisible();
  // The sign-in lasts through reloads (sessionStorage), so it may still be there.
  if (await signedIn.isVisible()) {
    await page.keyboard.press("Escape");
    return;
  }
  await signIn.click();
  await page.getByLabel("Име").fill(account.ownerName);
  await page.getByLabel("Лозинка", { exact: true }).fill(account.ownerPassword);
  await page.getByRole("button", { name: "Најави се" }).click();
  await expect(page.getByText(`Менаџер: ${account.ownerName}`)).toBeVisible();
  // The menu closes by itself, so it can't cover the page on a phone.
  await expect(signIn.or(signedIn)).toHaveCount(0);
}

/** The wizard's date step: an event needs a start and an end time (0191). */
export async function fillEventTimes(page: Page, start = "18:00", end = "23:00"): Promise<void> {
  await page.getByLabel("Почеток").fill(start);
  await page.getByLabel("Крај").fill(end);
}

export type CoupleAccount = { coupleNames: string; username: string; password: string };

/** Flow 2: from the venue panel's event list, create an event with couple credentials. */
export async function createEventWithCouple(
  page: Page,
  account: VenueAccount,
  menuNames: string[] = [],
  /** Also builds the event's own menu in the form's popup, from these dish ids. */
  customMenu?: { name: string; dishIds: string[] },
  /** 0220: also adds the optional second organizer (the groom; the first becomes the bride). */
  secondOrganizer?: { name: string; email: string; username: string; password: string },
): Promise<CoupleAccount> {
  const id = uniqueId();
  const couple = {
    coupleNames: `Ана & Марко ${id}`,
    username: `e2e-couple-${id}`,
    password: `Couple-pw-${id}`,
  };
  expect(couple.password.length).toBeGreaterThanOrEqual(10);

  await page.goto("/venue/events");
  // Creating an event now requires manager elevation (venue-manager-staff-login
  // spec) — done here, before the client-side Link click below, since a
  // page.goto afterward would drop it (final review finding: this test used
  // to create an event without ever elevating).
  await elevateAsOwner(page, account);
  await page.getByRole("link", { name: "Додади настан" }).click();
  await page.waitForURL("**/venue/events/new");

  // The new-event wizard (2026-10-20 redesign, seating-mode step added Project
  // A §1): type first (auto-advances), then seating mode (auto-advances), then
  // name, date, and straight through the optional steps to credentials/contact.
  await page.getByRole("button", { name: "Свадба" }).click();
  await page.getByRole("button", { name: "Цел простор" }).click();
  await page.getByLabel("Имиња на младенците").fill(couple.coupleNames);
  await page.getByRole("button", { name: "Понатаму" }).click();
  await pickFutureCalendarDate(page);
  await fillEventTimes(page);
  await page.getByRole("button", { name: "Понатаму" }).click();
  await page.getByRole("button", { name: "Понатаму" }).click(); // guests: default is fine
  // The venue's only hall is pre-checked; nothing else to pick on this step.
  await page.getByRole("button", { name: "Понатаму" }).click(); // rooms -> menu
  // menu: optional; the packages to offer (menus must already exist for the venue).
  for (const name of menuNames) await page.getByRole("button", { name, exact: true }).click();
  if (customMenu) {
    await page.getByRole("button", { name: /^Сопствено мени/ }).click();
    for (const dishId of customMenu.dishIds) await page.getByTestId(`pkg-toggle-${dishId}`).click();
    await page.getByRole("textbox", { name: "Име на пакетот" }).fill(customMenu.name);
    await page.getByRole("button", { name: "Зачувај мени" }).click();
    await expect(page.getByText(`Сопствено мени · ${countOf(customMenu.dishIds.length, "јадење", "јадења")}`)).toBeVisible();
  }
  await page.getByRole("button", { name: "Понатаму" }).click();
  // Asserted, not just clicked: the wizard's step count has shifted before
  // (a new step inserted between rooms and price) and silently left this
  // click one step short, hanging on a "Прескокни" that wasn't there yet.
  await expect(page.getByRole("heading", { name: "Колку чини настанот?" })).toBeVisible();
  await page.getByRole("button", { name: "Прескокни" }).click(); // price: optional
  // 0217: the credentials step is now the first organizer (own name, e-mail
  // and login); the returned username/password log in as that organizer.
  await page.getByLabel("Име и презиме").fill(`Ана ${id}`);
  await page.getByLabel(/^Е-пошта/).fill(`e2e-couple-${id}@example.com`);
  await page.getByLabel("Корисничко име").fill(couple.username);
  await page.getByLabel("Лозинка").fill(couple.password);
  if (secondOrganizer) {
    await page.locator("#ev-wiz-party").selectOption({ label: "Невеста" });
    await page.getByRole("button", { name: "Додади втор организатор (по желба)" }).click();
    await page.locator("#ev-wiz-o2-name").fill(secondOrganizer.name);
    await page.locator("#ev-wiz-o2-email").fill(secondOrganizer.email);
    await page.locator("#ev-wiz-o2-party").selectOption({ label: "Младоженец" });
    await page.locator("#ev-wiz-o2-username").fill(secondOrganizer.username);
    await page.locator("#ev-wiz-o2-password").fill(secondOrganizer.password);
  }
  await page.getByRole("button", { name: "Понатаму" }).click();
  await page.getByLabel(/^Е-пошта/).fill(`${couple.username}@example.mk`);
  await page.getByLabel(/^Телефон/).fill("070 123 456");
  await page.getByRole("button", { name: "Креирај настан" }).click();

  // Submitting shows a one-time credentials handover screen (the couple's
  // password is only ever visible here) before navigating away.
  await page.getByRole("button", { name: "Кон настаните" }).click();
  await page.waitForURL((url) => url.pathname === "/venue/events", { timeout: 30_000 });
  await page.getByRole("searchbox", { name: "Пребарај настан" }).fill(couple.coupleNames);
  await expect(page.getByText(couple.coupleNames).first()).toBeVisible();
  return couple;
}

/** Like createEventWithCouple, but the wizard also selects the given packages (menu templates of this venue) for the event. */
export async function createEventWithMenus(
  page: Page,
  account: VenueAccount,
  menuNames: string[],
): Promise<CoupleAccount> {
  return createEventWithCouple(page, account, menuNames);
}

/** Flow 3 (first half): sign the couple in at /couple/login. */
export async function loginCouple(page: Page, couple: CoupleAccount): Promise<void> {
  await page.goto("/couple/login");
  await page.getByLabel("Корисничко име").fill(couple.username);
  await page.getByLabel("Лозинка").fill(couple.password);
  await page.getByRole("button", { name: "Најави се" }).click();
  await page.waitForURL((url) => url.pathname === "/couple", { timeout: 30_000 });
}

/** A guest's row in the couple's list; its details and actions are behind the row. */
export function guestRow(page: Page, name: string): Locator {
  return page.locator("details.cg-item").filter({ has: page.locator("summary").getByText(name, { exact: true }) });
}

/** Opens a guest's row (only one is open at a time) and returns it. */
export async function openGuestRow(page: Page, name: string): Promise<Locator> {
  const row = guestRow(page, name);
  await expect(row).toBeVisible();
  if ((await row.getAttribute("open")) === null) await row.locator("summary").click();
  return row;
}

/** A signed-in couple with a fresh venue and event behind it. */
export async function setUpCouple(page: Page): Promise<CoupleAccount> {
  const account = await createVenueAndSignIn(page);
  const couple = await createEventWithCouple(page, account);
  // The couple signs in from its own browser, not the venue's; drop the
  // venue's cookies so the couple session is the only one in play.
  await page.context().clearCookies();
  await loginCouple(page, couple);
  return couple;
}

// Flow 4 (admin dashboard, spec §3.1): the admin panel is served from its own
// host — admin.<domain> in production, admin.localhost:<port> locally
// (*.localhost resolves to loopback in Chromium/macOS, no /etc/hosts entry
// needed). E2E_PORT is shared with playwright.config.ts (the machine runs
// several sessions, each on its own port).
const ADMIN_PORT = Number(process.env.E2E_PORT ?? 3200);
export const ADMIN_BASE = `http://admin.localhost:${ADMIN_PORT}`;

/** The current 6-digit code for an authenticator secret (RFC 6238: SHA-1, 30 s). */
export function totp(secret: string, atMs = Date.now()): string {
  const bits = [...secret.replace(/=+$/, "").toUpperCase()]
    .map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const hash = createHmac("sha1", key).update(counter).digest();
  const offset = hash[19] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export type AdminAccount = { email: string; password: string; userId: string };

/**
 * Creates a platform admin with the service role, then signs in through the
 * real admin UI at ADMIN_BASE/login. Resolves once the panel's overview page
 * has loaded on the given `page`.
 *
 * The caller must delete the returned `userId` (via adminClient()) once
 * done — this helper only creates, it never cleans up.
 */
export async function createAdminAndSignIn(page: Page): Promise<AdminAccount> {
  const id = uniqueId();
  const email = `e2e-admin-${id}@example.com`;
  const password = `Admin-pass-${id}`;

  const db = adminClient();
  const { data: created, error: createError } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: "platform_admin" },
  });
  if (createError || !created.user) throw createError ?? new Error("Failed to create the E2E admin user.");
  const userId = created.user.id;

  // From here on, delete the just-created user on any failure — otherwise a
  // mid-helper throw would leak an orphaned platform-admin account that no
  // caller's `finally` can clean up.
  try {
    await page.goto(`${ADMIN_BASE}/login`);
    await page.getByLabel("Е-пошта").fill(email);
    await page.getByLabel("Лозинка").fill(password);
    await page.getByRole("button", { name: "Најави се" }).click();
    // The first sign-in sets up the authenticator app (T0.4).
    await page.waitForURL((url) => url.pathname === "/admin/two-factor", { timeout: 30_000 });
    const secret = (await page.locator("code").innerText()).trim();
    await page.getByLabel("Код", { exact: true }).fill(totp(secret));
    await page.getByRole("button", { name: "Потврди" }).click();
    await page.waitForURL((url) => url.pathname === "/admin", { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Преглед" })).toBeVisible();

    return { email, password, userId };
  } catch (err) {
    await db.auth.admin.deleteUser(userId).catch(() => undefined);
    throw err;
  }
}
