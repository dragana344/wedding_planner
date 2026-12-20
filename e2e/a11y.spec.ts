import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { adminClient, elevateAsOwner, setUpCouple, createVenueAndSignIn, uniqueId } from "./helpers";

// TEST-007: automated accessibility audit (axe, WCAG 2.1 A/AA) of the key
// screens. Every screen's full result is attached to the report and serious/
// critical issues are printed. Rollout per the task: warn now; set
// A11Y_STRICT=1 (CI) to fail on them once the findings in
// docs/production/A11Y.md are fixed.

async function audit(page: Page, name: string, strict = process.env.A11Y_STRICT === "1") {
  await page.waitForLoadState("networkidle");
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  await test.info().attach(`axe-${name}.json`, { body: JSON.stringify(results.violations, null, 2), contentType: "application/json" });
  const blocking = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.help} - ${v.nodes.map((n) => n.target.join(" ")).slice(0, 5).join(", ")}`);
  for (const line of blocking) console.log(`[a11y] ${name}: ${line}`);
  test.info().annotations.push(...blocking.map((description) => ({ type: `a11y:${name}`, description })));
  if (strict) expect.soft(blocking, `${name}:\n${blocking.join("\n")}`).toEqual([]);
}

test("public screens", async ({ page }) => {
  for (const [path, name] of [
    ["/", "marketing"],
    ["/login", "login"],
    ["/signup", "signup"],
    ["/couple/login", "couple-login"],
  ] as const) {
    await page.goto(path);
    await audit(page, name);
  }
});

test("venue panel screens", async ({ page }) => {
  const account = await createVenueAndSignIn(page);
  // /venue/events/new and /venue/settings now require manager elevation to
  // show their real content (venue-manager-staff-login spec) — without
  // this, the audit would only ever see the "managers only" blocking
  // message, not the actual screen (final review finding). Each page.goto
  // is a real navigation, so elevation must be redone after every one.
  for (const [path, name] of [
    ["/venue", "venue-dashboard"],
    ["/venue/events/new", "venue-new-event"],
    ["/venue/reservations", "venue-reservations"],
    ["/venue/settings", "venue-settings"],
  ] as const) {
    await page.goto(path);
    if (path === "/venue/events/new" || path === "/venue/settings") await elevateAsOwner(page, account);
    await audit(page, name);
  }
});

test("couple panel and public invitation", async ({ page, anonPage }) => {
  const couple = await setUpCouple(page);
  for (const [path, name] of [
    ["/couple", "couple-home"],
    ["/couple/guests", "couple-guests"],
    ["/couple/invitation", "couple-invitation"],
    ["/couple/notifications", "couple-notifications"],
  ] as const) {
    await page.goto(path);
    await audit(page, name);
  }

  const admin = adminClient();
  const { data: event } = await admin.from("events").select("id").eq("couple_names", couple.coupleNames).single();
  const slug = `a11y${uniqueId()}`.slice(0, 20);
  await admin.from("event_invitations").insert({ event_id: event!.id, template_id: "romantic-floral", public_slug: slug });
  await anonPage.goto(`/invite/${slug}`);
  await audit(anonPage, "invitation");
});

// Session 4 (D2): pages built after the audit fail on serious/critical issues
// right away, whatever A11Y_STRICT says.
test("album, greetings and the guests' album page (strict)", async ({ page, anonPage }) => {
  await setUpCouple(page);
  for (const [path, name] of [
    ["/couple/album", "couple-album"],
    ["/couple/greetings", "couple-greetings"],
    ["/couple/album/qr", "couple-album-qr"],
  ] as const) {
    await page.goto(path);
    await audit(page, name, true);
  }
  await page.goto("/couple/album");
  await expect(page.locator(".s4-link")).toHaveText(/^https?:/);
  const guestUrl = new URL((await page.locator(".s4-link").textContent())!);
  await anonPage.goto(guestUrl.pathname);
  await audit(anonPage, "guest-album", true);
});

// 0227: every approved colour theme of the couple panel and of the public
// invitation passes axe's colour-contrast check (strict: any finding fails),
// on top of the computed WCAG pairs in tests/lib/pure/event-theme.test.ts.
async function auditContrast(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  const results = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  await test.info().attach(`axe-${name}.json`, { body: JSON.stringify(results.violations, null, 2), contentType: "application/json" });
  const found = results.violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(" ")}: ${n.any[0]?.message ?? v.help}`)).slice(0, 8);
  expect.soft(found, `${name}:\n${found.join("\n")}`).toEqual([]);
  const gradients = await gradientTextFailures(page);
  expect.soft(gradients, `${name}, text on a gradient:\n${gradients.join("\n")}`).toEqual([]);
}

// axe only reports text over a gradient as "incomplete", never as a violation:
// every button and link with a gradient behind its text is measured here
// against each of the gradient's stops.
function gradientTextFailures(page: Page) {
  return page.evaluate(() => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const lum = (c: string) => {
      const [r, g, b] = rgb(c).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const failures: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("button, a, [role=button]")) {
      const style = getComputedStyle(el);
      if (!style.backgroundImage.startsWith("linear-gradient") || !el.textContent?.trim()) continue;
      if (!el.checkVisibility() || (el as HTMLButtonElement).disabled) continue;
      const stops = style.backgroundImage.match(/rgba?\([^)]*\)/g) ?? [];
      const worst = Math.min(...stops.map((stop) => ratio(style.color, stop)));
      if (worst < 4.5) failures.push(`${el.className} "${el.textContent.trim().slice(0, 30)}": ${worst.toFixed(2)} (${style.color} on ${style.backgroundImage})`);
    }
    return failures;
  });
}

test("event colour themes (strict contrast)", async ({ page, anonPage }) => {
  test.setTimeout(900_000);
  const couple = await setUpCouple(page);
  const admin = adminClient();
  const { data: event } = await admin.from("events").select("id").eq("couple_names", couple.coupleNames).single();
  const slug = `thm${uniqueId()}`.slice(0, 20);
  await admin.from("event_invitations").insert({ event_id: event!.id, template_id: "romantic-floral", public_slug: slug });

  // The seating page needs a room on the event (this setup books none), and the guests' album page.
  const { data: venue } = await admin.from("events").select("venue_id").eq("id", event!.id).single();
  const { data: room } = await admin.from("rooms").insert({ venue_id: venue!.venue_id, name: "Градина" }).select("id").single();
  await admin.from("event_rooms").insert({ event_id: event!.id, room_id: room!.id });
  const seatingPath = `/couple/seating/${room!.id}`;
  await page.goto("/couple/album");
  await expect(page.locator(".s4-link")).toHaveText(/^https?:/);
  const albumPath = new URL((await page.locator(".s4-link").textContent())!).pathname;

  for (const themeId of ["ivory-gold", "blush-rose", "sage", "dusty-blue", "charcoal", "forest", "burgundy"]) {
    await admin.from("events").update({ theme_id: themeId }).eq("id", event!.id);
    for (const path of [
      "/couple", "/couple/account", "/couple/budget", "/couple/checklist",
      "/couple/guests", "/couple/agenda", "/couple/notes", "/couple/menu", "/couple/invitation", "/couple/album", "/couple/greetings", "/couple/packages", "/couple/support",
      seatingPath,
    ]) {
      await page.goto(path);
      // A redirect or the error screen would pass for the page that was asked for.
      await expect(page, `${path} was redirected`).toHaveURL((url) => url.pathname === path);
      await expect(page.getByRole("link", { name: "Почетна страница" }), `${path} shows the error screen`).toHaveCount(0);
      await auditContrast(page, `theme-${themeId}${path.replaceAll("/", "-")}`);
    }
    await anonPage.goto(`/invite/${slug}`);
    await expect(anonPage.locator("main[data-invitation-palette]")).toHaveAttribute("data-invitation-palette", themeId);
    await auditContrast(anonPage, `theme-${themeId}-invitation`);
    await anonPage.goto(albumPath);
    await auditContrast(anonPage, `theme-${themeId}-guest-album`);
    // The phone's bottom bar and the same buttons at 390 px.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/couple/guests");
    await auditContrast(page, `theme-${themeId}-phone-guests`);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});
