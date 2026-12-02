import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "fs";
import { Client } from "pg";
import { createClient } from "@supabase/supabase-js";

// 0201 (group D, decision 5b): a budget item's payments, the paid total the
// database keeps equal to their sum, the item's version stamp, and what
// happened to the amounts paid before payments existed.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let db: Client;
let venueId: string;
let eventId: string;
let otherEventId: string;

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw error;
  return data as NonNullable<T>;
}

type Item = { id: string; paid_amount: number; updated_at: string };
type Payment = { amount: number; paid_on: string | null; paid_by: string | null; note: string | null };

async function newItem(fields: Record<string, unknown> = {}, event = eventId): Promise<Item> {
  return must(admin.from("event_budget_items").insert({ event_id: event, category: "other", name: `Item ${stamp}`, ...fields }).select("*").single()) as Promise<Item>;
}

const item = (id: string) => must(admin.from("event_budget_items").select("*").eq("id", id).single()) as Promise<Item>;

async function payments(itemId: string): Promise<Payment[]> {
  return must(admin.from("event_budget_payments").select("amount, paid_on, paid_by, note").eq("item_id", itemId).order("created_at").order("amount")) as Promise<Payment[]>;
}

const pay = (itemId: string, fields: Record<string, unknown>, event = eventId) =>
  admin.from("event_budget_payments").insert({ item_id: itemId, event_id: event, ...fields }).select("id").single();

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await db.connect();
  venueId = (await must(admin.from("venues").insert({ name: `Budget Payments ${stamp}` }).select("id").single())).id;
  eventId = (await must(admin.from("events").insert({ venue_id: venueId, couple_names: "Payments A", event_date: "2027-10-01" }).select("id").single())).id;
  otherEventId = (await must(admin.from("events").insert({ venue_id: venueId, couple_names: "Payments B", event_date: "2027-10-02" }).select("id").single())).id;
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
  await db.end();
});

describe("event_budget_payments (0201)", () => {
  it("is a service-role-only table: RLS on, no policies, nothing for anon or signed-in staff", async () => {
    const { rows } = await db.query(
      `select c.relrowsecurity as rls, (select count(*) from pg_policy p where p.polrelid = c.oid)::int as policies
       from pg_class c where c.oid = 'public.event_budget_payments'::regclass`,
    );
    expect(rows[0]).toEqual({ rls: true, policies: 0 });
    const { rows: grants } = await db.query(
      `select grantee from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'event_budget_payments' and grantee in ('anon', 'authenticated')`,
    );
    expect(grants).toEqual([]);
    expect((await anon.from("event_budget_payments").select("id").limit(1)).error?.code).toBe("42501");
  });

  it("takes an amount above 0, who paid up to 60 characters and a note up to 200", async () => {
    const it1 = await newItem();
    expect((await pay(it1.id, { amount: 0 })).error?.code).toBe("23514");
    expect((await pay(it1.id, { amount: -5 })).error?.code).toBe("23514");
    expect((await pay(it1.id, { amount: 1e12 })).error?.code).toBe("23514");
    expect((await pay(it1.id, { amount: 10, paid_by: "а".repeat(61) })).error?.code).toBe("23514");
    expect((await pay(it1.id, { amount: 10, note: "б".repeat(201) })).error?.code).toBe("23514");
    expect((await pay(it1.id, { amount: 0.5, paid_on: "2027-03-01", paid_by: "а".repeat(60), note: "б".repeat(200) })).error).toBeNull();
    expect((await item(it1.id)).paid_amount).toBe(0.5);
  });

  it("a payment's event is always its item's event", async () => {
    const mine = await newItem();
    expect((await pay(mine.id, { amount: 10 }, otherEventId)).error?.code).toBe("23503");
    expect((await pay("00000000-0000-4000-8000-000000000000", { amount: 10 })).error?.code).toBe("23503");
    expect(await payments(mine.id)).toEqual([]);
  });

  it("paid_amount follows the payments: insert, change, delete", async () => {
    const it1 = await newItem({ estimated_amount: 1000 });
    const first = await must(pay(it1.id, { amount: 300, paid_on: "2027-03-01", paid_by: "Ана" }));
    await must(pay(it1.id, { amount: 200.25 }));
    expect((await item(it1.id)).paid_amount).toBe(500.25);

    await must(admin.from("event_budget_payments").update({ amount: 400 }).eq("id", first.id).select("id").single());
    expect((await item(it1.id)).paid_amount).toBe(600.25);

    await must(admin.from("event_budget_payments").delete().eq("id", first.id).select("id").single());
    expect((await item(it1.id)).paid_amount).toBe(200.25);

    await admin.from("event_budget_payments").delete().eq("item_id", it1.id);
    expect((await item(it1.id)).paid_amount).toBe(0);
  });

  it("an item written with a paid amount gets it as its first payment, with the date and who paid", async () => {
    const paid = await newItem({ paid_amount: 1500, payment_date: "2027-02-14", paid_by: "  Марко  " });
    expect(await payments(paid.id)).toEqual([{ amount: 1500, paid_on: "2027-02-14", paid_by: "Марко", note: null }]);
    expect((await item(paid.id)).paid_amount).toBe(1500);

    // A name longer than a payment holds is cut, not refused; nothing paid means no payment.
    const long = await newItem({ paid_amount: 10, paid_by: "в".repeat(80) });
    expect((await payments(long.id))[0].paid_by).toBe("в".repeat(60));
    expect(await payments((await newItem()).id)).toEqual([]);
    expect(await payments((await newItem({ paid_amount: 0, paid_by: "Ана" })).id)).toEqual([]);
  });

  it("a paid total written straight onto the item (code from before 0201) replaces the payments with that one amount", async () => {
    const it1 = await newItem();
    await must(pay(it1.id, { amount: 100 }));
    await must(pay(it1.id, { amount: 200 }));

    // The same total: the payments stay as they are.
    await must(admin.from("event_budget_items").update({ paid_amount: 300, name: "Renamed" }).eq("id", it1.id).select("id").single());
    expect((await payments(it1.id)).map((p) => p.amount)).toEqual([100, 200]);

    await must(admin.from("event_budget_items").update({ paid_amount: 750, payment_date: "2027-04-04", paid_by: "Ана" }).eq("id", it1.id).select("id").single());
    expect(await payments(it1.id)).toEqual([{ amount: 750, paid_on: "2027-04-04", paid_by: "Ана", note: null }]);
    expect((await item(it1.id)).paid_amount).toBe(750);

    await must(admin.from("event_budget_items").update({ paid_amount: 0 }).eq("id", it1.id).select("id").single());
    expect(await payments(it1.id)).toEqual([]);
    expect((await item(it1.id)).paid_amount).toBe(0);
  });

  it("the payments go with their item, and with the event", async () => {
    const it1 = await newItem({ paid_amount: 50 });
    const it2 = await newItem({ paid_amount: 60 }, otherEventId);
    await admin.from("event_budget_items").delete().eq("id", it1.id);
    expect(await payments(it1.id)).toEqual([]);

    expect(await payments(it2.id)).toHaveLength(1);
    await must(admin.rpc("erase_event_personal_data", { p_event_id: otherEventId, p_reason: "retention" }));
    expect((await admin.from("event_budget_payments").select("id").eq("event_id", otherEventId)).data).toEqual([]);
    expect((await admin.from("event_budget_items").select("id").eq("event_id", otherEventId)).data).toEqual([]);
  });
});

describe("event_budget_items.updated_at (0201)", () => {
  it("moves when the item itself changes, not when a payment does", async () => {
    const created = await newItem({ estimated_amount: 100, notes: "a" });

    await must(pay(created.id, { amount: 40 }));
    await admin.from("event_budget_payments").update({ amount: 45 }).eq("item_id", created.id);
    const afterPayments = await item(created.id);
    expect(afterPayments.paid_amount).toBe(45);
    expect(afterPayments.updated_at).toBe(created.updated_at);

    // Saving the same values again is not a change either.
    await admin.from("event_budget_items").update({ name: `Item ${stamp}`, estimated_amount: 100, notes: "a" }).eq("id", created.id);
    expect((await item(created.id)).updated_at).toBe(created.updated_at);

    let last = created.updated_at;
    for (const change of [{ name: "New name" }, { estimated_amount: 120 }, { estimated_amount: null }, { notes: null }, { category: "catering" }, { custom_label: "x" }]) {
      await admin.from("event_budget_items").update(change).eq("id", created.id);
      const now = (await item(created.id)).updated_at;
      expect(new Date(now).getTime(), JSON.stringify(change)).toBeGreaterThanOrEqual(new Date(last).getTime());
      expect(now, JSON.stringify(change)).not.toBe(last);
      last = now;
    }
  });
});

describe("0201 migration: what was paid before payments existed", () => {
  // The statement the migration ran once, taken from the file itself.
  const backfill = /insert into public\.event_budget_payments \(item_id, event_id, amount, paid_on, paid_by, created_at\)[\s\S]*?;/.exec(
    readFileSync("supabase/migrations/0201_budget_payments.sql", "utf8"),
  )![0];

  it("turns each item's paid amount into one payment (date and who kept), once", async () => {
    await db.query("begin");
    try {
      // Rows as they were before 0201: written with the triggers off, so no payment is made for them.
      await db.query("set local session_replication_role = replica");
      const { rows } = await db.query(
        `insert into public.event_budget_items (event_id, category, name, paid_amount, payment_date, paid_by, created_at) values
           ($1, 'other', 'old paid', 2500, '2026-05-05', '  Ана  ', '2026-05-01T08:00:00Z'),
           ($1, 'other', 'old bare', 10.5, null, null, '2026-05-02T08:00:00Z'),
           ($1, 'other', 'old long', 7, null, $2, '2026-05-03T08:00:00Z'),
           ($1, 'other', 'old unpaid', 0, '2026-05-05', 'Марко', '2026-05-04T08:00:00Z')
         returning id`,
        [eventId, "г".repeat(90)],
      );
      const ids = rows.map((r) => r.id as string);
      await db.query("set local session_replication_role = origin");

      await db.query(backfill);
      const made = async () =>
        (
          await db.query(
            `select i.name, p.event_id, p.amount::float8 as amount, p.paid_on::text as paid_on, p.paid_by, p.note, p.created_at = i.created_at as same_time
             from public.event_budget_payments p join public.event_budget_items i on i.id = p.item_id
             where p.item_id = any($1) order by i.created_at`,
            [ids],
          )
        ).rows;
      const expected = [
        { name: "old paid", event_id: eventId, amount: 2500, paid_on: "2026-05-05", paid_by: "Ана", note: null, same_time: true },
        { name: "old bare", event_id: eventId, amount: 10.5, paid_on: null, paid_by: null, note: null, same_time: true },
        { name: "old long", event_id: eventId, amount: 7, paid_on: null, paid_by: "г".repeat(60), note: null, same_time: true },
      ];
      expect(await made()).toEqual(expected);
      // The totals are what they were.
      const totals = await db.query("select name, paid_amount::float8 as paid from public.event_budget_items where id = any($1) order by created_at", [ids]);
      expect(totals.rows.map((r) => r.paid)).toEqual([2500, 10.5, 7, 0]);

      // Run again: nothing is added — not for these, and (rows written by this very
      // transaction, whatever other tests are doing meanwhile) not for anyone else's items.
      await db.query(backfill);
      expect(await made()).toEqual(expected);
      const others = await db.query(
        "select count(*)::int as n from public.event_budget_payments where item_id <> all($1) and xmin = pg_current_xact_id()::xid",
        [ids],
      );
      expect(others.rows[0].n).toBe(0);
    } finally {
      await db.query("rollback");
    }
  });

  it("left no item whose paid amount is not the sum of its payments", async () => {
    const { rows } = await db.query(
      `select i.id from public.event_budget_items i
       where i.paid_amount <> coalesce((select sum(p.amount) from public.event_budget_payments p where p.item_id = i.id), 0)`,
    );
    expect(rows).toEqual([]);
  });
});
