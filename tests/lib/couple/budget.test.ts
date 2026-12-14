// @vitest-environment node
import { describe, it, expect, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import {
  listBudgetItems,
  getBudgetItem,
  addBudgetItem,
  updateBudgetItem,
  deleteBudgetItem,
  getBudgetSummary,
  addBudgetPayment,
  updateBudgetPayment,
  deleteBudgetPayment,
  BUDGET_ITEM_GONE_ERROR,
  BUDGET_PAYMENT_GONE_ERROR,
} from "@/lib/couple/budget";
import { STALE_MESSAGE, StaleError } from "@/lib/api/stale";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const venueIds: string[] = [];

async function newEvent(name: string, eventDate: string, extra: Record<string, unknown> = {}): Promise<string> {
  const { data: venue } = await admin.from("venues").insert({ name: `Budget ${name} Venue` }).select().single();
  venueIds.push(venue!.id);
  const { data: event } = await admin
    .from("events")
    .insert({ venue_id: venue!.id, couple_names: `${name} Couple`, event_date: eventDate, ...extra })
    .select()
    .single();
  return event!.id;
}

const unpaid = { paid_amount: 0, paid_by: null, payment_date: null, notes: null } as const;

afterAll(async () => {
  await admin.from("venues").delete().in("id", venueIds);
});

describe("lib/couple/budget", () => {
  it("adds, lists, updates, deletes items, and computes a summary including the live venue line", async () => {
    const eventId = await newEvent("Main", "2027-09-01", { total_price: 9000, deposit_paid: 2000 });

    // "Платено досега" on the add form becomes the item's first payment (0201).
    const catering = await addBudgetItem(eventId, {
      category: "catering",
      custom_label: null,
      name: "Restaurant X",
      estimated_amount: 5000,
      paid_amount: 1000,
      paid_by: "Марко",
      payment_date: "2027-01-10",
      notes: null,
    });
    const flowers = await addBudgetItem(eventId, { category: "flowers_decor", custom_label: null, name: "Florist Y", estimated_amount: 800, ...unpaid });
    expect(catering.name).toBe("Restaurant X");
    expect(catering.paid_amount).toBe(1000);
    expect(catering.payments).toEqual([
      { id: expect.any(String), item_id: catering.id, amount: 1000, paid_on: "2027-01-10", paid_by: "Марко", note: null, created_at: expect.any(String), updated_at: expect.any(String) },
    ]);
    expect(flowers.payments).toEqual([]);
    expect(flowers.paid_amount).toBe(0);

    const listed = await listBudgetItems(eventId);
    expect(listed).toHaveLength(2);
    expect(listed[0].payments).toHaveLength(1);

    const updated = await updateBudgetItem(eventId, catering.id, {
      category: "catering",
      custom_label: null,
      name: "Restaurant X (confirmed)",
      estimated_amount: 5200,
      notes: "Депозит платен однапред",
    });
    expect(updated.name).toBe("Restaurant X (confirmed)");
    expect(updated.estimated_amount).toBe(5200);
    expect(updated.notes).toBe("Депозит платен однапред");
    // Editing the item leaves what was paid alone.
    expect(updated.paid_amount).toBe(1000);
    expect(updated.payments).toHaveLength(1);

    const summary = await getBudgetSummary(eventId);
    expect(summary.venue).toEqual({ estimated_amount: 9000, paid_amount: 2000 });
    expect(summary.items).toHaveLength(2);
    // venue (9000 est / 2000 paid) + catering (5200/1000) + flowers (800/0)
    expect(summary.totalEstimated).toBe(9000 + 5200 + 800);
    expect(summary.totalPaid).toBe(2000 + 1000 + 0);
    expect(summary.remaining).toBe(summary.totalEstimated - summary.totalPaid);

    await deleteBudgetItem(eventId, flowers.id);
    expect(await listBudgetItems(eventId)).toHaveLength(1);
  });

  it("treats null venue price/deposit as 0 in the summary, and reports them as null on the venue line", async () => {
    const eventId = await newEvent("Null", "2027-09-02");

    const summary = await getBudgetSummary(eventId);
    expect(summary.venue).toEqual({ estimated_amount: null, paid_amount: null });
    expect(summary.totalEstimated).toBe(0);
    expect(summary.totalPaid).toBe(0);
  });

  it("counts everything the venue recorded as paid (0187 amount_paid, deposit included) on the venue line", async () => {
    const eventId = await newEvent("AmountPaid", "2027-09-03", { total_price: 100000, deposit_paid: 20000, amount_paid: 80000 });

    const summary = await getBudgetSummary(eventId);
    expect(summary.venue).toEqual({ estimated_amount: 100000, paid_amount: 80000 });
    expect(summary.totalPaid).toBe(80000);
    expect(summary.remaining).toBe(20000);
  });

  it("falls back to the deposit when the venue recorded only the deposit (amount_paid null)", async () => {
    const eventId = await newEvent("DepositOnly", "2027-09-04", { total_price: 100000, deposit_paid: 20000 });

    const summary = await getBudgetSummary(eventId);
    expect(summary.venue).toEqual({ estimated_amount: 100000, paid_amount: 20000 });
    expect(summary.totalPaid).toBe(20000);
  });

  it("lists items in fixed category order (catalog order, not alphabetical), with 'other' last", async () => {
    const eventId = await newEvent("Category Order", "2027-09-05");

    // Insert in an order that is neither alphabetical nor catalog order.
    await addBudgetItem(eventId, { category: "videography", custom_label: null, name: "Videographer", estimated_amount: 100, ...unpaid });
    await addBudgetItem(eventId, { category: "attire", custom_label: null, name: "Dress", estimated_amount: 100, ...unpaid });
    await addBudgetItem(eventId, { category: "other", custom_label: "Misc", name: "Misc item", estimated_amount: 100, ...unpaid });
    await addBudgetItem(eventId, { category: "catering", custom_label: null, name: "Caterer", estimated_amount: 100, ...unpaid });

    const listed = await listBudgetItems(eventId);
    // Catalog order (lib/couple/budget-categories.ts) is: catering, photography,
    // videography, flowers_decor, music_entertainment, attire, invitations_stationery,
    // transportation, other — so videography precedes attire, and other is last.
    expect(listed.map((i) => i.category)).toEqual(["catering", "videography", "attire", "other"]);
  });

  it("refuses to update or delete an item belonging to a different event", async () => {
    const eventA = await newEvent("Scope A", "2027-09-03");
    const eventB = await newEvent("Scope B", "2027-09-04");

    const item = await addBudgetItem(eventA, { category: "other", custom_label: "Misc", name: "A's item", estimated_amount: null, ...unpaid });
    await expect(
      updateBudgetItem(eventB, item.id, { category: "other", custom_label: null, name: "hijacked", estimated_amount: null, notes: null }),
    ).rejects.toThrow(BUDGET_ITEM_GONE_ERROR);
    // Not even with the item's real version stamp — and the refusal carries nothing of A's.
    await expect(
      updateBudgetItem(eventB, item.id, { category: "other", custom_label: null, name: "hijacked", estimated_amount: null, notes: null }, item.updated_at),
    ).rejects.toThrow(BUDGET_ITEM_GONE_ERROR);
    await deleteBudgetItem(eventB, item.id);
    expect(await getBudgetItem(eventB, item.id)).toBeNull();
    const [mine] = await listBudgetItems(eventA);
    expect(mine.name).toBe("A's item");
  });
});

describe("lib/couple/budget — payments (0201)", () => {
  it("paid = the sum of the item's payments, through add, edit and delete; payments come back oldest first, undated last", async () => {
    const eventId = await newEvent("Payments", "2027-09-06", { total_price: 1000, deposit_paid: 100 });
    const item = await addBudgetItem(eventId, { category: "photography", custom_label: null, name: "Фотограф", estimated_amount: 40000, ...unpaid });

    let now = await addBudgetPayment(eventId, item.id, { amount: 5000, paid_on: "2027-05-20", paid_by: "Марко", note: null });
    now = await addBudgetPayment(eventId, item.id, { amount: 15000, paid_on: "2027-03-01", paid_by: "Ана", note: "Капаро" });
    now = await addBudgetPayment(eventId, item.id, { amount: 250.5, paid_on: null, paid_by: null, note: null });
    expect(now.paid_amount).toBe(20250.5);
    expect(now.payments.map((p) => [p.paid_on, p.amount, p.paid_by, p.note])).toEqual([
      ["2027-03-01", 15000, "Ана", "Капаро"],
      ["2027-05-20", 5000, "Марко", null],
      [null, 250.5, null, null],
    ]);
    // A payment is not a change of the item itself: its version stays, so an open "Измени" form is not made stale.
    expect(now.updated_at).toBe(item.updated_at);

    const march = now.payments[0];
    now = await updateBudgetPayment(eventId, item.id, march.id, { amount: 16000, paid_on: "2027-06-01", paid_by: "Ана и Марко", note: null });
    expect(now.paid_amount).toBe(21250.5);
    expect(now.payments.map((p) => [p.paid_on, p.amount, p.paid_by])).toEqual([
      ["2027-05-20", 5000, "Марко"],
      ["2027-06-01", 16000, "Ана и Марко"],
      [null, 250.5, null],
    ]);

    now = await deleteBudgetPayment(eventId, item.id, now.payments[2].id);
    expect(now.paid_amount).toBe(21000);
    expect(now.payments).toHaveLength(2);

    // The page's totals read the same number.
    const summary = await getBudgetSummary(eventId);
    expect(summary.totalPaid).toBe(100 + 21000);
    expect(summary.remaining).toBe(1000 + 40000 - 21100);

    // Deleting the last ones brings it back to nothing paid.
    now = await deleteBudgetPayment(eventId, item.id, now.payments[0].id);
    now = await deleteBudgetPayment(eventId, item.id, now.payments[0].id);
    expect(now).toMatchObject({ paid_amount: 0, payments: [] });
  });

  it("two payments saved at the same moment are both counted", async () => {
    const eventId = await newEvent("Race", "2027-09-07");
    const item = await addBudgetItem(eventId, { category: "other", custom_label: null, name: "Бенд", estimated_amount: null, ...unpaid });
    await Promise.all(Array.from({ length: 8 }, (_, i) => addBudgetPayment(eventId, item.id, { amount: 100 + i, paid_on: null, paid_by: null, note: null })));
    const now = await getBudgetItem(eventId, item.id);
    expect(now!.payments).toHaveLength(8);
    expect(now!.paid_amount).toBe(100 * 8 + 28);
  });

  it("deleting the item deletes its payments", async () => {
    const eventId = await newEvent("Cascade", "2027-09-08");
    const item = await addBudgetItem(eventId, { category: "other", custom_label: null, name: "Торта", estimated_amount: 3000, ...unpaid, paid_amount: 500 });
    await addBudgetPayment(eventId, item.id, { amount: 700, paid_on: null, paid_by: null, note: null });
    expect((await admin.from("event_budget_payments").select("id").eq("item_id", item.id)).data).toHaveLength(2);

    await deleteBudgetItem(eventId, item.id);
    expect((await admin.from("event_budget_payments").select("id").eq("item_id", item.id)).data).toEqual([]);
  });

  it("never touches another event's item or payment", async () => {
    const eventA = await newEvent("Pay Scope A", "2027-09-09");
    const eventB = await newEvent("Pay Scope B", "2027-09-10");
    const itemA = await addBudgetItem(eventA, { category: "other", custom_label: null, name: "A's item", estimated_amount: null, ...unpaid, paid_amount: 300 });
    const itemB = await addBudgetItem(eventB, { category: "other", custom_label: null, name: "B's item", estimated_amount: null, ...unpaid });
    const paymentA = itemA.payments[0];
    const input = { amount: 999, paid_on: null, paid_by: "hijack", note: null };

    // B adding to / changing / deleting on A's item.
    await expect(addBudgetPayment(eventB, itemA.id, input)).rejects.toThrow(BUDGET_ITEM_GONE_ERROR);
    await expect(updateBudgetPayment(eventB, itemA.id, paymentA.id, input)).rejects.toThrow(BUDGET_PAYMENT_GONE_ERROR);
    await expect(deleteBudgetPayment(eventB, itemA.id, paymentA.id)).rejects.toThrow(BUDGET_ITEM_GONE_ERROR);
    // B naming its own item but A's payment.
    await expect(updateBudgetPayment(eventB, itemB.id, paymentA.id, input)).rejects.toThrow(BUDGET_PAYMENT_GONE_ERROR);
    expect((await deleteBudgetPayment(eventB, itemB.id, paymentA.id)).payments).toEqual([]);

    expect(await getBudgetItem(eventA, itemA.id)).toMatchObject({ paid_amount: 300, payments: [{ id: paymentA.id, amount: 300, paid_by: null }] });
    expect((await getBudgetItem(eventB, itemB.id))!.payments).toEqual([]);
  });

  it("an item that is gone, or a payment that is gone, says so", async () => {
    const eventId = await newEvent("Gone", "2027-09-11");
    const item = await addBudgetItem(eventId, { category: "other", custom_label: null, name: "Свеќи", estimated_amount: null, ...unpaid, paid_amount: 50 });
    const input = { amount: 10, paid_on: null, paid_by: null, note: null };
    const paymentId = item.payments[0].id;
    await deleteBudgetPayment(eventId, item.id, paymentId);
    await expect(updateBudgetPayment(eventId, item.id, paymentId, input)).rejects.toThrow(BUDGET_PAYMENT_GONE_ERROR);
    // Deleting it a second time (two phones) is fine.
    expect((await deleteBudgetPayment(eventId, item.id, paymentId)).payments).toEqual([]);

    await deleteBudgetItem(eventId, item.id);
    await expect(addBudgetPayment(eventId, item.id, input)).rejects.toThrow(BUDGET_ITEM_GONE_ERROR);
  });
});

describe("lib/couple/budget — two people editing one item (decision 3)", () => {
  const fields = { category: "other", custom_label: null, estimated_amount: 100, notes: null } as const;

  it("refuses a save made from an older version, with the item as it is now; nothing is written", async () => {
    const eventId = await newEvent("Stale", "2027-09-12");
    const loaded = await addBudgetItem(eventId, { ...fields, name: "Бенд", ...unpaid });

    // The other person saves first.
    const theirs = await updateBudgetItem(eventId, loaded.id, { ...fields, name: "Бенд (нивно)" }, loaded.updated_at);
    expect(theirs.updated_at).not.toBe(loaded.updated_at);

    const mine = updateBudgetItem(eventId, loaded.id, { ...fields, name: "Бенд (мое)" }, loaded.updated_at);
    await expect(mine).rejects.toBeInstanceOf(StaleError);
    const err = (await mine.catch((e) => e)) as StaleError<{ name: string; updated_at: string }>;
    expect(err.message).toBe(STALE_MESSAGE);
    expect(err.current).toMatchObject({ id: loaded.id, name: "Бенд (нивно)", updated_at: theirs.updated_at });
    expect((await getBudgetItem(eventId, loaded.id))!.name).toBe("Бенд (нивно)");

    // Re-applied on top of the version the refusal handed back, it goes through.
    const again = await updateBudgetItem(eventId, loaded.id, { ...fields, name: "Бенд (мое)" }, err.current.updated_at);
    expect(again.name).toBe("Бенд (мое)");
  });

  it("the version reads the same whether spelled +00:00 or Z", async () => {
    const eventId = await newEvent("Spelling", "2027-09-13");
    const loaded = await addBudgetItem(eventId, { ...fields, name: "Торта", ...unpaid });
    const asZ = loaded.updated_at.replace("+00:00", "Z");
    expect(asZ).not.toBe(loaded.updated_at);
    expect((await updateBudgetItem(eventId, loaded.id, { ...fields, name: "Торта 2" }, asZ)).name).toBe("Торта 2");
  });

  it("of two saves from the same version at the same moment, exactly one goes through", async () => {
    const eventId = await newEvent("Same Moment", "2027-09-14");
    const loaded = await addBudgetItem(eventId, { ...fields, name: "Цвеќе", ...unpaid });
    const results = await Promise.allSettled(
      ["прво", "второ", "трето", "четврто"].map((name) => updateBudgetItem(eventId, loaded.id, { ...fields, name }, loaded.updated_at)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(StaleError);
  });

  it("a save that sends no version is not checked (last write wins, as before)", async () => {
    const eventId = await newEvent("No Version", "2027-09-15");
    const loaded = await addBudgetItem(eventId, { ...fields, name: "Бенд", ...unpaid });
    await updateBudgetItem(eventId, loaded.id, { ...fields, name: "Бенд 2" }, loaded.updated_at);
    expect((await updateBudgetItem(eventId, loaded.id, { ...fields, name: "Бенд 3" })).name).toBe("Бенд 3");
  });
});

describe("lib/couple/budget — stale payment save (0225)", () => {
  const input = { amount: 100, paid_on: null, paid_by: "Ана", note: null };
  const fields = { category: "other", custom_label: null, estimated_amount: null, notes: null };

  it("a save from an older version of the payment is refused with the line as it is now; re-applied on their version it lands", async () => {
    const eventId = await newEvent("Stale Payment", "2027-09-20");
    const item = await addBudgetItem(eventId, { ...fields, name: "Бенд", ...unpaid });
    const loaded = (await addBudgetPayment(eventId, item.id, input)).payments[0];
    expect(loaded.updated_at).toBeTruthy();

    const theirs = (await updateBudgetPayment(eventId, item.id, loaded.id, { ...input, amount: 200 }, loaded.updated_at)).payments[0];
    expect(theirs.updated_at).not.toBe(loaded.updated_at);

    const mine = updateBudgetPayment(eventId, item.id, loaded.id, { ...input, amount: 300 }, loaded.updated_at);
    await expect(mine).rejects.toBeInstanceOf(StaleError);
    const err = (await mine.catch((e) => e)) as StaleError<{ id: string; payments: { id: string; amount: number; updated_at: string }[] }>;
    expect(err.message).toBe(STALE_MESSAGE);
    expect(err.current.id).toBe(item.id);
    expect(err.current.payments[0]).toMatchObject({ id: loaded.id, amount: 200, updated_at: theirs.updated_at });

    const again = await updateBudgetPayment(eventId, item.id, loaded.id, { ...input, amount: 300 }, err.current.payments[0].updated_at);
    expect(again.payments[0].amount).toBe(300);
  });

  it("a save that sends no version is not checked, and a payment that is gone is still 'gone', not stale", async () => {
    const eventId = await newEvent("Stale Payment None", "2027-09-21");
    const item = await addBudgetItem(eventId, { ...fields, name: "Бенд", ...unpaid });
    const loaded = (await addBudgetPayment(eventId, item.id, input)).payments[0];
    await updateBudgetPayment(eventId, item.id, loaded.id, { ...input, amount: 150 }, loaded.updated_at);
    expect((await updateBudgetPayment(eventId, item.id, loaded.id, { ...input, amount: 175 })).payments[0].amount).toBe(175);
    await deleteBudgetPayment(eventId, item.id, loaded.id);
    await expect(updateBudgetPayment(eventId, item.id, loaded.id, input, loaded.updated_at)).rejects.toThrow(BUDGET_PAYMENT_GONE_ERROR);
  });
});
