import { test, expect } from "./fixtures";
import { adminClient, createVenueAndSignIn } from "./helpers";

// Admin spec D8 / group E decision 4: a blocked venue's staff see
// BlockedScreen on every panel page, with the data export and the support
// area still there. The pages render nothing without a venue and leave the
// decision to the layout, so they never redirect a blocked user to /login.
test("a blocked venue's staff see the blocked screen, the export and support on the panel pages", async ({ page }) => {
  const venue = await createVenueAndSignIn(page);
  const admin = adminClient();
  const { data, error } = await admin.from("venues").select("id").eq("name", venue.venueName).single();
  expect(error).toBeNull();
  const venueId = data!.id as string;

  try {
    const { error: blockError } = await admin.from("venues").update({ restriction: "blocked", restriction_reason: "E2E блокирање" }).eq("id", venueId);
    expect(blockError).toBeNull();

    for (const path of ["/venue", "/venue/events"]) {
      await page.goto(path);
      await expect(page.getByText("Пристапот е привремено оневозможен.")).toBeVisible();
      await expect(page.getByText("E2E блокирање")).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, "\\/")}$`));
    }
    await expect(page.getByRole("button", { name: "Преземи ги податоците" })).toBeVisible();
    await expect(page.getByText("Пријавете проблем")).toBeVisible();
  } finally {
    await admin.from("venues").update({ restriction: "none" }).eq("id", venueId);
  }
});

// Decision 4: read-only — the banner on every page, changes refused by the server.
test("a read-only venue's staff see the banner and their changes are refused", async ({ page }) => {
  const venue = await createVenueAndSignIn(page);
  const admin = adminClient();
  const { data } = await admin.from("venues").select("id").eq("name", venue.venueName).single();
  const venueId = data!.id as string;

  try {
    await admin.from("venues").update({ restriction: "read_only", restriction_reason: "E2E само читање" }).eq("id", venueId);
    await page.goto("/venue");
    await expect(page.getByRole("alert").filter({ hasText: "Сметката е само за читање — контактирајте нè." })).toBeVisible();
    await expect(page.getByText("E2E само читање")).toBeVisible();

    const res = await page.request.post("/api/venue/rooms", { data: { name: "E2E сала" } });
    expect(res.status()).toBe(403);
    expect((await res.json()).error).toBe("Сметката е само за читање — контактирајте нè.");
  } finally {
    await admin.from("venues").update({ restriction: "none" }).eq("id", venueId);
  }
});

// Decision 4: a warning is a banner only.
test("a warned venue sees the banner with the default text", async ({ page }) => {
  const venue = await createVenueAndSignIn(page);
  const admin = adminClient();
  const { data } = await admin.from("venues").select("id").eq("name", venue.venueName).single();
  const venueId = data!.id as string;

  try {
    await admin.from("venues").update({ restriction: "warning", restriction_reason: null }).eq("id", venueId);
    await page.goto("/venue");
    await expect(page.getByRole("alert").filter({ hasText: "Плаќањето доцни — контактирајте нè." })).toBeVisible();
  } finally {
    await admin.from("venues").update({ restriction: "none" }).eq("id", venueId);
  }
});
