import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { COUPLE_EVENT_HEADER, type RouteHandler } from "@/lib/api/handler";
import { COUPLE_ACCESS_PHASE_HEADER, READ_ONLY_MESSAGE } from "@/lib/couple/access";
import { STALE_MESSAGE } from "@/lib/api/stale";
import * as budgetRoute from "@/app/api/couple/budget/route";
import * as itemRoute from "@/app/api/couple/budget/[id]/route";
import * as paymentsRoute from "@/app/api/couple/budget/[id]/payments/route";
import * as paymentRoute from "@/app/api/couple/budget/[id]/payments/[paymentId]/route";

// Group D, budget: the item's payments (0201), a save refused when someone
// else changed the item meanwhile (409, decision 3), and all of it closed in
// the read-only period after the event.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let venueId: string;
let eventId: string;
let otherEventId: string;

type Body = Record<string, unknown>;
type ItemJson = {
  id: string; name: string; estimated_amount: number | null; paid_amount: number; notes: string | null; updated_at: string;
  payments: { id: string; amount: number; paid_on: string | null; paid_by: string | null; note: string | null }[];
};

async function call<P>(handler: RouteHandler<P>, params: P, method: string, body?: Body, opts: { event?: string; phase?: string } = {}) {
  const headers = new Headers({ [COUPLE_EVENT_HEADER]: opts.event ?? eventId });
  if (opts.phase) headers.set(COUPLE_ACCESS_PHASE_HEADER, opts.phase);
  if (body !== undefined) headers.set("content-type", "application/json");
  const res = await handler(
    new NextRequest("http://localhost/api/couple/budget", { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    { params },
  );
  return { status: res.status, json: (await res.json()) as Body };
}

const NONE = {} as Record<string, never>;

async function newItem(fields: Body = {}, event = eventId): Promise<ItemJson> {
  const res = await call(budgetRoute.POST, NONE, "POST", { category: "other", name: "Бенд", estimated_amount: 30000, ...fields }, { event });
  expect(res.status).toBe(200);
  return res.json as unknown as ItemJson;
}

const edit = { category: "other", name: "Бенд", estimated_amount: 30000 };
const MISSING = "00000000-0000-4000-8000-000000000000";

beforeAll(async () => {
  const venue = await admin.from("venues").insert({ name: `Budget Routes ${stamp}` }).select("id").single();
  venueId = venue.data!.id;
  const event = async (fields: Body) => {
    const { data, error } = await admin.from("events").insert({ venue_id: venueId, ...fields }).select("id").single();
    if (error) throw error;
    return data.id as string;
  };
  eventId = await event({ couple_names: "Routes A", event_date: "2027-10-05", total_price: 100000, deposit_paid: 10000 });
  otherEventId = await event({ couple_names: "Routes B", event_date: "2027-10-06" });
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("budget routes — items", () => {
  it("POST makes the item, with what was already paid as its first payment; GET lists it with its payments", async () => {
    const created = await newItem({ paid_amount: 5000, paid_by: "Ана", payment_date: "2027-03-01", notes: "Договор" });
    expect(created).toMatchObject({ name: "Бенд", estimated_amount: 30000, paid_amount: 5000, notes: "Договор" });
    expect(created.payments).toEqual([expect.objectContaining({ amount: 5000, paid_on: "2027-03-01", paid_by: "Ана", note: null })]);
    expect(created.updated_at).toEqual(expect.any(String));

    const { status, json } = await call(budgetRoute.GET, NONE, "GET");
    expect(status).toBe(200);
    const listed = (json.items as ItemJson[]).find((i) => i.id === created.id)!;
    expect(listed.payments).toHaveLength(1);
    expect(json.totalPaid).toBe(10000 + (json.items as ItemJson[]).reduce((n, i) => n + i.paid_amount, 0));
  });

  it("PATCH saves the item's own fields and ignores a paid amount sent with them", async () => {
    const created = await newItem({ paid_amount: 5000 });
    const { status, json } = await call(itemRoute.PATCH, { id: created.id }, "PATCH", {
      ...edit, name: "Бенд „Синтезис“", notes: "Свират до 02:00", paid_amount: 99999, paid_by: "x", payment_date: "2020-01-01", updated_at: created.updated_at,
    });
    expect(status).toBe(200);
    expect(json).toMatchObject({ name: "Бенд „Синтезис“", notes: "Свират до 02:00", paid_amount: 5000 });
    expect((json as unknown as ItemJson).payments).toHaveLength(1);
    expect(json.updated_at).not.toBe(created.updated_at);
  });

  it("PATCH from an older version is refused with 409, the message and the item as it is now; nothing is saved", async () => {
    const loaded = await newItem();
    const theirs = await call(itemRoute.PATCH, { id: loaded.id }, "PATCH", { ...edit, name: "Бенд (нивно)", estimated_amount: 35000, updated_at: loaded.updated_at });
    expect(theirs.status).toBe(200);

    const mine = await call(itemRoute.PATCH, { id: loaded.id }, "PATCH", { ...edit, name: "Бенд (мое)", updated_at: loaded.updated_at });
    expect(mine.status).toBe(409);
    expect(mine.json.error).toBe(STALE_MESSAGE);
    expect(mine.json.error).toBe("Некој друг го измени ова во меѓувреме.");
    expect(mine.json.current).toMatchObject({ id: loaded.id, name: "Бенд (нивно)", estimated_amount: 35000, updated_at: theirs.json.updated_at, payments: [] });
    expect((await admin.from("event_budget_items").select("name").eq("id", loaded.id).single()).data).toEqual({ name: "Бенд (нивно)" });

    // Sent again from the version the 409 handed back, the same text is saved.
    const again = await call(itemRoute.PATCH, { id: loaded.id }, "PATCH", {
      ...edit, name: "Бенд (мое)", updated_at: (mine.json.current as ItemJson).updated_at,
    });
    expect(again.status).toBe(200);
    expect(again.json.name).toBe("Бенд (мое)");
  });

  it("a payment added meanwhile does not make the item's own edit stale", async () => {
    const loaded = await newItem();
    expect((await call(paymentsRoute.POST, { id: loaded.id }, "POST", { amount: 1000 })).status).toBe(200);
    const saved = await call(itemRoute.PATCH, { id: loaded.id }, "PATCH", { ...edit, name: "Бенд 2", updated_at: loaded.updated_at });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({ name: "Бенд 2", paid_amount: 1000 });
  });

  it("PATCH refuses a version that is not a timestamp, and an item that is gone", async () => {
    const created = await newItem();
    expect((await call(itemRoute.PATCH, { id: created.id }, "PATCH", { ...edit, updated_at: "yesterday" })).status).toBe(400);
    const gone = await call(itemRoute.PATCH, { id: MISSING }, "PATCH", { ...edit, updated_at: created.updated_at });
    expect(gone.status).toBe(400);
    expect(gone.json).toEqual({ error: "Ставката повеќе не постои." });
  });

  it("another event's item: a 400 that says nothing about it — never a 409 carrying it", async () => {
    const theirs = await newItem({ name: "Туѓа ставка", paid_amount: 700 }, otherEventId);
    for (const updated_at of [theirs.updated_at, "2020-01-01T00:00:00+00:00", undefined]) {
      const res = await call(itemRoute.PATCH, { id: theirs.id }, "PATCH", { ...edit, name: "hijacked", ...(updated_at ? { updated_at } : {}) });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.json)).not.toContain("Туѓа ставка");
      expect(res.json.current).toBeUndefined();
    }
    const paymentId = theirs.payments[0].id;
    expect((await call(paymentsRoute.POST, { id: theirs.id }, "POST", { amount: 5 })).status).toBe(400);
    expect((await call(paymentRoute.PATCH, { id: theirs.id, paymentId }, "PATCH", { amount: 5 })).status).toBe(400);
    const del = await call(paymentRoute.DELETE, { id: theirs.id, paymentId }, "DELETE");
    expect(del.status).toBe(400);
    expect(JSON.stringify(del.json)).not.toContain("Туѓа ставка");

    const { data } = await admin.from("event_budget_items").select("name, paid_amount, event_budget_payments(amount)").eq("id", theirs.id).single();
    expect(data).toEqual({ name: "Туѓа ставка", paid_amount: 700, event_budget_payments: [{ amount: 700 }] });
  });

  it("DELETE removes the item and its payments", async () => {
    const created = await newItem({ paid_amount: 100 });
    await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 50 });
    expect((await call(itemRoute.DELETE, { id: created.id }, "DELETE")).json).toEqual({ ok: true });
    expect((await admin.from("event_budget_payments").select("id").eq("item_id", created.id)).data).toEqual([]);
  });
});

describe("budget routes — payments", () => {
  it("POST, PATCH and DELETE each answer with the whole item: payments in date order and the new paid total", async () => {
    const created = await newItem();

    let res = await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 5000, paid_on: "2027-05-20", paid_by: "  Марко ", note: "" });
    expect(res.status).toBe(200);
    res = await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 15000.5, paid_on: "2027-03-01", paid_by: "Ана", note: " Капаро " });
    let now = res.json as unknown as ItemJson;
    expect(now.paid_amount).toBe(20000.5);
    expect(now.payments.map((p) => [p.paid_on, p.amount, p.paid_by, p.note])).toEqual([
      ["2027-03-01", 15000.5, "Ана", "Капаро"],
      ["2027-05-20", 5000, "Марко", null],
    ]);

    // Only the amount is required; an empty date, name or note is stored as none.
    res = await call(paymentRoute.PATCH, { id: created.id, paymentId: now.payments[0].id }, "PATCH", { amount: 10000, paid_on: "", paid_by: "", note: null });
    expect(res.status).toBe(200);
    now = res.json as unknown as ItemJson;
    expect(now.paid_amount).toBe(15000);
    expect(now.payments.map((p) => [p.paid_on, p.amount, p.paid_by, p.note])).toEqual([
      ["2027-05-20", 5000, "Марко", null],
      [null, 10000, null, null],
    ]);

    res = await call(paymentRoute.DELETE, { id: created.id, paymentId: now.payments[0].id }, "DELETE");
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ id: created.id, paid_amount: 10000, payments: [{ amount: 10000 }] });

    const summary = await call(budgetRoute.GET, NONE, "GET");
    expect((summary.json.items as ItemJson[]).find((i) => i.id === created.id)!.paid_amount).toBe(10000);
  });

  it("refuses an amount that is not above 0, a name over 60 or a note over 200 characters, a bad date and bad ids", async () => {
    const created = await newItem();
    const post = (body: Body) => call(paymentsRoute.POST, { id: created.id }, "POST", body);

    expect((await post({ amount: 0 })).json).toEqual({ error: "Внесете износ поголем од 0." });
    expect((await post({ amount: -10 })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect((await post({ amount: "100" })).status).toBe(400);
    expect((await post({ amount: 1e13 })).status).toBe(400);
    expect((await post({ amount: 10, paid_by: "а".repeat(61) })).status).toBe(400);
    expect((await post({ amount: 10, note: "б".repeat(201) })).status).toBe(400);
    expect((await post({ amount: 10, paid_on: "01.03.2027" })).status).toBe(400);
    expect((await post({ amount: 10, paid_by: "а".repeat(60), note: "б".repeat(200) })).status).toBe(200);

    expect((await call(paymentsRoute.POST, { id: "nope" }, "POST", { amount: 10 })).status).toBe(400);
    expect((await call(paymentRoute.PATCH, { id: created.id, paymentId: "nope" }, "PATCH", { amount: 10 })).status).toBe(400);
    expect((await call(paymentRoute.DELETE, { id: created.id, paymentId: "nope" }, "DELETE")).status).toBe(400);

    const now = (await call(budgetRoute.GET, NONE, "GET")).json.items as ItemJson[];
    expect(now.find((i) => i.id === created.id)!.payments).toHaveLength(1);
  });

  it("0204: an item takes 50 payments; the 51st is refused with a friendly message, and room comes back when one is deleted", async () => {
    const created = await newItem();
    const { error } = await admin
      .from("event_budget_payments")
      .insert(Array.from({ length: 49 }, (_, i) => ({ item_id: created.id, event_id: eventId, amount: 100 + i })));
    expect(error).toBeNull();

    const fiftieth = await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 10 });
    expect(fiftieth.status).toBe(200);
    expect((fiftieth.json as unknown as ItemJson).payments).toHaveLength(50);

    const over = await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 10 });
    expect(over.status).toBe(400);
    expect(over.json).toEqual({ error: "Една ставка може да има најмногу 50 плаќања. За следните додајте нова ставка." });
    // Two at the same moment can't both slip past the count either.
    const { error: direct } = await admin.from("event_budget_payments").insert({ item_id: created.id, event_id: eventId, amount: 1 });
    expect(direct?.code).toBe("BP050");

    // Changing or deleting one of the 50 still works.
    const first = (fiftieth.json as unknown as ItemJson).payments[0];
    expect((await call(paymentRoute.PATCH, { id: created.id, paymentId: first.id }, "PATCH", { amount: 7 })).status).toBe(200);
    expect((await call(paymentRoute.DELETE, { id: created.id, paymentId: first.id }, "DELETE")).status).toBe(200);
    expect((await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 10 })).status).toBe(200);
  });

  it("0204: amounts stop below the database's own bound, for a payment and for a new item", async () => {
    const created = await newItem();
    expect((await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 1e12 })).status).toBe(400);
    expect((await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 1e12 - 1 })).status).toBe(200);
    const item = { category: "other", name: "Голема ставка" };
    expect((await call(budgetRoute.POST, NONE, "POST", { ...item, paid_amount: 1e12 })).status).toBe(400);
    expect((await call(budgetRoute.POST, NONE, "POST", { ...item, estimated_amount: 1e12 })).status).toBe(400);
    expect((await call(itemRoute.PATCH, { id: created.id }, "PATCH", { ...edit, estimated_amount: 1e12 })).status).toBe(400);
  });

  it("0204: the add form's 'who paid' has the payment's own limit of 60 characters — nothing is cut short silently", async () => {
    const item = { category: "other", name: "Цвеќе", paid_amount: 500 };
    expect((await call(budgetRoute.POST, NONE, "POST", { ...item, paid_by: "а".repeat(61) })).status).toBe(400);
    const ok = await call(budgetRoute.POST, NONE, "POST", { ...item, paid_by: "а".repeat(60) });
    expect(ok.status).toBe(200);
    expect((ok.json as unknown as ItemJson).payments[0].paid_by).toBe("а".repeat(60));
  });

  it("a payment or an item that is gone says so", async () => {
    const created = await newItem({ paid_amount: 100 });
    const paymentId = created.payments[0].id;
    expect((await call(paymentRoute.PATCH, { id: created.id, paymentId: MISSING }, "PATCH", { amount: 10 })).json).toEqual({ error: "Плаќањето повеќе не постои." });
    expect((await call(paymentsRoute.POST, { id: MISSING }, "POST", { amount: 10 })).json).toEqual({ error: "Ставката повеќе не постои." });
    // A payment belongs to its item: named under another item of the same event it is not found.
    const other = await newItem();
    expect((await call(paymentRoute.PATCH, { id: other.id, paymentId }, "PATCH", { amount: 10 })).status).toBe(400);
    expect((await call(paymentRoute.DELETE, { id: other.id, paymentId }, "DELETE")).json).toMatchObject({ id: other.id, payments: [] });
    expect((await admin.from("event_budget_payments").select("amount").eq("id", paymentId).single()).data).toEqual({ amount: 100 });
  });

  it("needs a signed-in couple", async () => {
    const noSession = new NextRequest("http://localhost/api/couple/budget", { method: "POST", body: JSON.stringify({ amount: 10 }), headers: { "content-type": "application/json" } });
    const res = await paymentsRoute.POST(noSession, { params: { id: MISSING } });
    expect(res.status).toBe(401);
  });
});

describe("budget routes — read-only after the event", () => {
  it("every budget write is refused with 403 and changes nothing; reading still works", async () => {
    const created = await newItem({ paid_amount: 100 });
    const paymentId = created.payments[0].id;
    const memories = { phase: "memories" };

    const writes = [
      await call(budgetRoute.POST, NONE, "POST", { category: "other", name: "Нова" }, memories),
      await call(itemRoute.PATCH, { id: created.id }, "PATCH", { ...edit, name: "После" }, memories),
      await call(itemRoute.DELETE, { id: created.id }, "DELETE", undefined, memories),
      await call(paymentsRoute.POST, { id: created.id }, "POST", { amount: 10 }, memories),
      await call(paymentRoute.PATCH, { id: created.id, paymentId }, "PATCH", { amount: 10 }, memories),
      await call(paymentRoute.DELETE, { id: created.id, paymentId }, "DELETE", undefined, memories),
    ];
    for (const res of writes) {
      expect(res.status).toBe(403);
      expect(res.json).toEqual({ error: READ_ONLY_MESSAGE });
    }

    const read = await call(budgetRoute.GET, NONE, "GET", undefined, memories);
    expect(read.status).toBe(200);
    expect((read.json.items as ItemJson[]).find((i) => i.id === created.id)).toMatchObject({ name: "Бенд", paid_amount: 100, payments: [{ id: paymentId, amount: 100 }] });
  });
});
