import { execFileSync } from "child_process";
import { readFileSync, writeFileSync } from "fs";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { adminClient, createVenueAndSignIn, elevateAsOwner, futureDate, uniqueId, type VenueAccount } from "./helpers";

// "Распоред по маса за кујна": the restaurant sees table, seat and menu, never
// a guest's name — in the event window, on the kitchen sheet and its sketch, in
// the PDF, on the seating plan and in the data export.

const EMPTY = "Распоредот на маси сè уште не е направен — нема што да се прикаже";

async function must<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

type Seeded = {
  account: VenueAccount;
  eventId: string;
  coupleNames: string;
  menuA: string;
  menuB: string;
  /** Every name the restaurant must never receive. */
  guestNames: string[];
};

/**
 * A venue (signed in on `page`) with one hall of three tables and an event.
 * `seated`: seven seats on tables 1 and 2 (table 3 stays empty), one confirmed
 * guest without a seat, and a sending that stands for nine people.
 */
async function seed(page: Page, { seated }: { seated: boolean }): Promise<Seeded> {
  const db = adminClient();
  const id = uniqueId();
  const account = await createVenueAndSignIn(page);
  const venueId = (await must(db.from("venues").select("id").eq("name", account.venueName).single())).id as string;
  const roomId = (await must(db.from("rooms").insert({ venue_id: venueId, name: "Кристална сала" }).select("id").single())).id as string;
  const tableType = await must(
    db.from("table_types").insert({ room_id: roomId, name: "Тркалезна 8", shape: "round", seats: 8, width_cm: 180, length_cm: 180, quantity: 5 }).select("id").single(),
  );
  const menuA = `Месо ${id}`;
  const menuB = `Посно ${id}`;
  const idA = (await must(db.from("menu_templates").insert({ venue_id: venueId, name: menuA }).select("id").single())).id as string;
  const idB = (await must(db.from("menu_templates").insert({ venue_id: venueId, name: menuB }).select("id").single())).id as string;
  const coupleNames = `Кујна & Тест ${id}`;
  const eventId = (await must(db.from("events").insert({ venue_id: venueId, couple_names: coupleNames, event_date: futureDate() }).select("id").single())).id as string;
  await must(db.from("event_rooms").insert({ event_id: eventId, room_id: roomId }));
  await must(db.from("event_menu_templates").insert([idA, idB].map((m) => ({ event_id: eventId, menu_template_id: m }))));

  // Inserted one by one: the table numbers follow the order of creation.
  const tables: string[] = [];
  for (const x of [100, 450, 800]) {
    const element = await must(
      db.from("event_layout_elements")
        .insert({ event_id: eventId, room_id: roomId, element_type: "table", table_type_id: tableType.id, x_cm: x, y_cm: 150, width_cm: 180, length_cm: 180 })
        .select("id")
        .single(),
    );
    tables.push(element.id as string);
  }

  const name = (first: string) => `${first} Тајновска${id}`;
  const manual = name("Рачна");
  const guestNames = ["Гордана", "Горан", "Невенка", "Мирко", "Нестане"].map(name);

  const guest = async (
    fullName: string,
    opts: { status?: string; party?: number; menus?: Record<string, number>; allergies?: string },
    table: number,
    seats: number[],
  ) => {
    const row = await must(
      db.from("event_guests")
        .insert({ event_id: eventId, full_name: fullName, rsvp_status: opts.status ?? "confirmed", party_size: opts.party ?? 1, allergies: opts.allergies ?? null })
        .select("id")
        .single(),
    );
    const counts = Object.entries(opts.menus ?? {}).map(([menu_template_id, count]) => ({ guest_id: row.id, menu_template_id, count }));
    if (counts.length) await must(db.from("event_guest_menu_counts").insert(counts));
    if (seats.length) {
      await must(
        db.from("event_seat_assignments").insert(
          seats.map((seat_number) => ({ event_id: eventId, room_id: roomId, layout_element_id: tables[table], seat_number, guest_id: row.id })),
        ),
      );
    }
  };

  const on = (seats: number[]) => (seated ? seats : []);
  await guest(guestNames[0], { party: 2, menus: { [idA]: 2 } }, 0, on([1, 2]));
  await guest(guestNames[1], { menus: { [idB]: 1 }, allergies: "ореви" }, 0, on([3]));
  await guest(guestNames[2], { status: "invited" }, 1, on([1]));
  await guest(guestNames[3], { party: 2, menus: { [idA]: 1, [idB]: 1 } }, 1, on([2, 3]));
  await guest(guestNames[4], { menus: { [idA]: 1 }, allergies: "без глутен" }, 0, []);
  if (seated) {
    await must(db.from("event_seat_assignments").insert({ event_id: eventId, room_id: roomId, layout_element_id: tables[1], seat_number: 4, guest_name: manual }));
  }
  // Sent either way: with nobody seated there must still be no "seated X of Y".
  // Real counts as confirmed above (4 + 2), plus three estimated meals: nine people.
  await must(
    db.from("event_menu_submissions").insert({
      event_id: eventId,
      sent_by: "Парот",
      counts: { [idA]: 4, [idB]: 2 },
      menu_titles: { [idA]: menuA, [idB]: menuB },
      total: 6,
      estimated_counts: { [idA]: 3 },
      estimated_total: 3,
      unanswered: 3,
      // An old-style row with the writer's name: it must never reach the venue.
      allergy_notes: [{ menuId: idB, menuName: menuB, notes: [{ guestName: guestNames[1], text: "ореви" }] }],
    }),
  );

  return { account, eventId, coupleNames, menuA, menuB, guestNames: [...guestNames, manual] };
}

/** Keeps every text response the restaurant's browser receives from now on. */
function recordResponses(page: Page): Promise<{ url: string; body: string }>[] {
  const bodies: Promise<{ url: string; body: string }>[] = [];
  page.on("response", (response) => {
    const type = response.headers()["content-type"] ?? "";
    if (!/json|html|text\/x-component|text\/plain|csv/.test(type)) return;
    // A body can be gone after a navigation or a redirect: nothing to check then.
    bodies.push(response.text().then((body) => ({ url: response.url(), body }), () => ({ url: response.url(), body: "" })));
  });
  return bodies;
}

/** The surname every seeded guest (and the hand-typed seat) shares. */
function expectNoNames(text: string, names: string[], where: string) {
  for (const name of names) expect(text, `${where} shows ${name}`).not.toContain(name.split(" ")[1]);
}

async function openEvent(page: Page, coupleNames: string, asManager?: VenueAccount): Promise<Locator> {
  await page.goto("/venue/events");
  if (asManager) await elevateAsOwner(page, asManager);
  await page.getByRole("searchbox", { name: "Пребарај настан" }).fill(coupleNames);
  await page.getByRole("button", { name: `Отвори ${coupleNames}` }).click();
  const section = page.getByRole("group", { name: "Распоред по маса за кујна" });
  await expect(section).toBeVisible();
  return section;
}

/** The seat rows of one table, as "seat|menu". */
async function seatRows(section: Locator, table: string): Promise<string[]> {
  const rows = section.getByRole("region", { name: table, exact: true }).locator("tbody tr");
  return rows.evaluateAll((trs) => trs.map((tr) => Array.from(tr.children, (td) => td.textContent ?? "").join("|")));
}

async function expectTables(section: Locator, { menuA, menuB }: Seeded) {
  await expect(section.getByText("Зафатени места: 7")).toBeVisible();
  await expect(section.getByText("Распоредот не е завршен: седнати се 7 од 9 лица.")).toBeVisible();
  await expect(section.getByText(`${menuA} — столчиња 3, испратено 4`)).toBeVisible();

  expect(await seatRows(section, "Маса 1")).toEqual([`1|${menuA}`, `2|${menuA}`, `3|${menuB}`]);
  expect(await seatRows(section, "Маса 2")).toEqual(["2|Мешано (група 1)", "3|Мешано (група 1)"]);
  await expect(section.getByRole("region", { name: "Маса 3" })).toHaveCount(0);

  const first = section.getByRole("region", { name: "Маса 1", exact: true });
  await expect(first.getByRole("heading", { name: "Маса 1 · 3 места" })).toBeVisible();
  await expect(first.getByText(`2× ${menuA} · 1× ${menuB}`, { exact: true })).toBeVisible();
  await expect(first.getByText("Алергии: ореви ×1")).toBeVisible();

  const second = section.getByRole("region", { name: "Маса 2", exact: true });
  await expect(second.getByRole("heading", { name: "Маса 2 · 4 места" })).toBeVisible();
  await expect(second.getByText("2 места без избрано мени", { exact: true })).toBeVisible();
  await expect(second.getByText(`Мешана група 1: група од 2: 1× ${menuA} + 1× ${menuB} (на оваа маса: 2)`)).toBeVisible();

  // One list of allergies, each once, with the tables it goes to.
  await expect(section.getByText("Бројката е колку покани ја пријавиле алергијата, не колку оброци.")).toHaveCount(1);
  await expect(section.getByRole("listitem").filter({ hasText: "без глутен — 1 пријава" })).toHaveText("без глутен — 1 пријавабез распоредено место: 1");
  await expect(section.getByRole("listitem").filter({ hasText: "ореви — 1 пријава" })).toHaveText("ореви — 1 пријаваМаса 1: 1");
  await expect(section.getByText("1 маса без заседнати гости не е прикажана.")).toBeVisible();
}

function pdfToText(pdf: Buffer, file: string): string | null {
  writeFileSync(file, pdf);
  try {
    return execFileSync("pdftotext", ["-enc", "UTF-8", file, "-"], { stdio: ["ignore", "pipe", "ignore"] }).toString();
  } catch (error) {
    // Without poppler the text cannot be read; compressed bytes prove nothing.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

test("the restaurant sees table, seat and menu — and no guest name anywhere", async ({ page }, testInfo) => {
  test.slow();
  const seeded = await seed(page, { seated: true });
  const { account, eventId, coupleNames, menuA, guestNames } = seeded;
  const responses = recordResponses(page);

  // The event window.
  const section = await openEvent(page, coupleNames);
  await expectTables(section, seeded);
  expectNoNames(await page.content(), guestNames, "the event window");

  // The seating plan of the hall.
  const seatList = page.waitForResponse((r) => r.url().includes("/rpc/event_seat_list") && r.ok());
  await page.getByRole("button", { name: "Отвори седење" }).click();
  const overlay = page.locator(".seating-overlay-panel");
  await expect(overlay.getByRole("heading", { name: `Кристална сала — ${coupleNames}` })).toBeVisible();
  // What the database itself sends for the taken seats, before the app touches it.
  const seats = await (await seatList).text();
  expect(seats).toContain("Зафатено");
  expectNoNames(seats, guestNames, "the seat list");
  await expect(overlay.getByText("Се вчитува распоредот...")).toHaveCount(0);
  expectNoNames(await overlay.innerHTML(), guestNames, "the seating plan");
  await overlay.getByRole("button", { name: "Затвори", exact: true }).click();

  // The kitchen sheet, with the sketch of the hall.
  const sheetLink = section.getByRole("link", { name: "Печати лист за кујна" });
  await expect(sheetLink).toHaveAttribute("href", `/venue/events/${eventId}/print/kitchen`);
  await page.goto(`/venue/events/${eventId}/print/kitchen`);
  const sheet = page.getByRole("region", { name: "Лист за кујна" });
  await expectTables(sheet, seeded);
  const sketch = sheet.getByRole("figure", { name: "Скица на сала Кристална сала" });
  await expect(sketch.getByTestId("kitchen-sketch-svg")).toBeVisible();
  expect((await sketch.locator("text").allTextContents()).map((t) => t.trim()).sort()).toEqual(["1", "2", "3"]);
  expectNoNames(await page.content(), guestNames, "the kitchen sheet");

  // The sketch link of the event window (the printed plan).
  await page.goto(`/venue/events/${eventId}/print/plan`);
  await expect(page.getByTestId("print-plan-svg")).toBeVisible();
  expectNoNames(await page.content(), guestNames, "the printed plan");

  // The PDF route.
  const response = await page.request.get(`/api/venue/events/${eventId}/kitchen-tables/pdf`);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");
  const pdf = await response.body();
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  const text = pdfToText(pdf, testInfo.outputPath("kitchen.pdf"));
  if (text === null) {
    testInfo.annotations.push({ type: "skipped-check", description: "pdftotext not installed: PDF text not read" });
  } else {
    expect(text).toContain("Маса 1");
    expect(text).toContain("Маса 2");
    expect(text).toContain(menuA);
    expectNoNames(text, guestNames, "the PDF");
  }

  // The button in the event window downloads the same file.
  const again = await openEvent(page, coupleNames);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    again.getByRole("button", { name: "Преземи PDF по маса" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("kujna-po-masa.pdf");
  expect(readFileSync((await download.path())!).subarray(0, 4).toString()).toBe("%PDF");

  // The venue's own data export.
  await page.goto("/venue/settings");
  await elevateAsOwner(page, account);
  const [exported] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Преземи ги податоците" }).click(),
  ]);
  const data = readFileSync((await exported.path())!).toString("utf8");
  expect(data).toContain(coupleNames);
  expectNoNames(data, guestNames, "the data export");

  // A manager gets the editable plan: still no names.
  const asManager = await openEvent(page, coupleNames, account);
  await expect(asManager.getByText("Зафатени места: 7")).toBeVisible();
  const managerSeats = page.waitForResponse((r) => r.url().includes("/rpc/event_seat_list") && r.ok());
  await page.getByRole("button", { name: "Отвори седење" }).click();
  expectNoNames(await (await managerSeats).text(), guestNames, "the manager's seat list");
  await expect(page.locator(".seating-overlay-panel").getByText("Се вчитува распоредот...")).toHaveCount(0);
  expectNoNames(await page.content(), guestNames, "the manager's event window");

  // Nothing the browser was sent along the way carried a name.
  const received = await Promise.all(responses);
  expect(received.some((r) => r.url.endsWith("/kitchen-tables") && r.body.includes(menuA))).toBe(true);
  for (const r of received) expectNoNames(r.body, guestNames, r.url);
});

test("no seating yet: the section, the sheet and the PDF say so", async ({ page }, testInfo) => {
  const { eventId, coupleNames, guestNames } = await seed(page, { seated: false });

  const section = await openEvent(page, coupleNames);
  await expect(section.getByText(EMPTY)).toBeVisible();
  // The allergies of confirmed guests stay visible even with nobody seated.
  await expect(section.getByText("без глутен — 1 пријава")).toBeVisible();
  await expect(section.getByText("ореви — 1 пријава")).toBeVisible();
  await expect(section.locator("tbody tr")).toHaveCount(0);
  await expect(section.getByText("Распоредот не е завршен")).toHaveCount(0);

  await page.goto(`/venue/events/${eventId}/print/kitchen`);
  const sheet = page.getByRole("region", { name: "Лист за кујна" });
  await expect(sheet.getByText(EMPTY)).toBeVisible();
  await expect(sheet.getByTestId("kitchen-sketch-svg")).toBeVisible();
  expectNoNames(await page.content(), guestNames, "the empty kitchen sheet");

  const response = await page.request.get(`/api/venue/events/${eventId}/kitchen-tables/pdf`);
  expect(response.status()).toBe(200);
  const pdf = await response.body();
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  const text = pdfToText(pdf, testInfo.outputPath("kitchen-empty.pdf"));
  if (text !== null) {
    expect(text.replace(/\s+/g, " ")).toContain("сè уште не е направен");
    expectNoNames(text, guestNames, "the empty PDF");
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const overflow = (target: Locator) => target.evaluate((el) => el.scrollWidth - el.clientWidth);

  test("the section and the kitchen sheet do not scroll sideways", async ({ page }, testInfo) => {
    const seeded = await seed(page, { seated: true });

    const section = await openEvent(page, seeded.coupleNames);
    await expectTables(section, seeded);
    // The window scrolls on its own, so the page's width alone would miss it.
    expect(await overflow(page.locator("html")), "the page").toBeLessThanOrEqual(0);
    const sideways = await section.evaluate((el) => {
      const found: string[] = [];
      for (let node: HTMLElement | null = el as HTMLElement; node; node = node.parentElement) {
        if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== "visible") found.push(node.className || node.tagName);
      }
      const edge = document.documentElement.clientWidth;
      for (const child of Array.from(el.querySelectorAll<HTMLElement>("*"))) {
        if (child.getBoundingClientRect().right > edge + 1) found.push(child.className || child.tagName);
      }
      return found;
    });
    expect(sideways, "the event window").toEqual([]);
    // Pictures for a person to look at (test-results/): layout is not all a test can judge.
    await section.screenshot({ path: testInfo.outputPath("section-phone.png") });

    await page.goto(`/venue/events/${seeded.eventId}/print/kitchen`);
    await expect(page.getByTestId("kitchen-sketch-svg")).toBeVisible();
    expect(await overflow(page.locator("html")), "the kitchen sheet").toBeLessThanOrEqual(0);
    // A centred page wider than the screen would be cut off on the left too.
    const box = (await page.getByRole("region", { name: "Лист за кујна" }).boundingBox())!;
    expect(box.x, "the sheet's left edge").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "the sheet's right edge").toBeLessThanOrEqual(390);
    await page.screenshot({ path: testInfo.outputPath("sheet-phone.png"), fullPage: true });
  });
});
