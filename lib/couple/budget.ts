import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { BUDGET_CATEGORIES } from "@/lib/couple/budget-categories";
import { MAX_LIST_ROWS, checkListBound } from "@/lib/list-bound";
import { StaleError } from "@/lib/api/stale";

/** One payment towards a budget line (0201): when, how much, who paid. */
export interface BudgetPayment {
  id: string;
  item_id: string;
  amount: number;
  paid_on: string | null;
  paid_by: string | null;
  note: string | null;
  created_at: string;
  /** The payment's version: sent back with an edit, so a stale save is refused (0225). */
  updated_at: string;
}

export interface BudgetPaymentInput {
  amount: number;
  paid_on: string | null;
  paid_by: string | null;
  note: string | null;
}

export interface BudgetItem {
  id: string;
  event_id: string;
  category: string;
  custom_label: string | null;
  name: string;
  estimated_amount: number | null;
  /** The sum of `payments`, kept by the database (0201). */
  paid_amount: number;
  notes: string | null;
  created_at: string;
  /** The line's version: sent back with an edit, so a stale save is refused. */
  updated_at: string;
  /** Oldest first; payments without a date last. */
  payments: BudgetPayment[];
}

/** What "Измени" changes on a line. Payments have their own functions. */
export interface BudgetItemFields {
  category: string;
  custom_label: string | null;
  name: string;
  estimated_amount: number | null;
  notes: string | null;
}

/**
 * A new line. A `paid_amount` above 0 becomes the line's first payment, with
 * `payment_date` and `paid_by` (the database makes it, 0201).
 */
export interface BudgetItemInput extends BudgetItemFields {
  paid_amount: number;
  paid_by: string | null;
  payment_date: string | null;
}

export interface VenueBudgetLine {
  estimated_amount: number | null;
  paid_amount: number | null;
}

export interface BudgetSummary {
  venue: VenueBudgetLine;
  items: BudgetItem[];
  totalEstimated: number;
  totalPaid: number;
  remaining: number;
}

export const BUDGET_ITEM_GONE_ERROR = "Ставката повеќе не постои.";
export const BUDGET_PAYMENT_GONE_ERROR = "Плаќањето повеќе не постои.";
/** A line holds at most this many payments (the database refuses the next one, 0204). */
export const BUDGET_PAYMENTS_MAX = 50;
export const BUDGET_PAYMENTS_FULL_ERROR = `Една ставка може да има најмногу ${BUDGET_PAYMENTS_MAX} плаќања. За следните додајте нова ставка.`;

const PAYMENT_COLUMNS = "id, item_id, amount, paid_on, paid_by, note, created_at, updated_at";
const COLUMNS = `id, event_id, category, custom_label, name, estimated_amount, paid_amount, notes, created_at, updated_at, payments:event_budget_payments(${PAYMENT_COLUMNS})`;

function categoryIndex(categoryId: string): number {
  const idx = BUDGET_CATEGORIES.findIndex((c) => c.id === categoryId);
  return idx === -1 ? BUDGET_CATEGORIES.length : idx;
}

function sortBudgetItems(items: BudgetItem[]): BudgetItem[] {
  return [...items].sort((a, b) => {
    const catDiff = categoryIndex(a.category) - categoryIndex(b.category);
    if (catDiff !== 0) return catDiff;
    return a.created_at.localeCompare(b.created_at);
  });
}

/** By date, undated last; the order they were typed in breaks ties. */
function sortPayments(payments: BudgetPayment[]): BudgetPayment[] {
  return [...payments].sort((a, b) => {
    if (a.paid_on !== b.paid_on) {
      if (a.paid_on === null) return 1;
      if (b.paid_on === null) return -1;
      return a.paid_on.localeCompare(b.paid_on);
    }
    return a.created_at.localeCompare(b.created_at);
  });
}

function withSortedPayments(item: BudgetItem): BudgetItem {
  return { ...item, payments: sortPayments(item.payments ?? []) };
}

export async function listBudgetItems(eventId: string): Promise<BudgetItem[]> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_budget_items")
    .select(COLUMNS)
    .eq("event_id", eventId)
    .order("created_at")
    .limit(MAX_LIST_ROWS);
  if (error) throw error;
  return sortBudgetItems(checkListBound(data, "event_budget_items").map(withSortedPayments));
}

/** One line with its payments; null when the event has no such line. */
export async function getBudgetItem(eventId: string, itemId: string): Promise<BudgetItem | null> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_budget_items")
    .select(COLUMNS)
    .eq("id", itemId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) throw error;
  return data ? withSortedPayments(data) : null;
}

async function mustGetBudgetItem(eventId: string, itemId: string): Promise<BudgetItem> {
  const item = await getBudgetItem(eventId, itemId);
  if (!item) throw new Error(BUDGET_ITEM_GONE_ERROR);
  return item;
}

export async function addBudgetItem(eventId: string, input: BudgetItemInput): Promise<BudgetItem> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_budget_items")
    .insert({ event_id: eventId, ...input })
    .select("id")
    .single();
  if (error) throw error;
  // Read again: the first payment is made by the database after the insert.
  return mustGetBudgetItem(eventId, data.id);
}

/**
 * Saves the line's own fields. `loadedUpdatedAt` is the `updated_at` the form
 * opened with: when the line changed since, nothing is saved and a StaleError
 * carries the line as it is now. Without it nothing is checked.
 */
export async function updateBudgetItem(
  eventId: string,
  itemId: string,
  input: BudgetItemFields,
  loadedUpdatedAt?: string | null,
): Promise<BudgetItem> {
  const client = createServiceRoleClient();
  let query = client.from("event_budget_items").update(input).eq("id", itemId).eq("event_id", eventId);
  // Part of the UPDATE itself, so two saves at the same moment can't both pass.
  if (loadedUpdatedAt) query = query.eq("updated_at", loadedUpdatedAt);
  const { data, error } = await query.select("id");
  if (error) throw error;
  const current = await mustGetBudgetItem(eventId, itemId);
  if (data.length === 0) throw new StaleError(current);
  return current;
}

export async function deleteBudgetItem(eventId: string, itemId: string): Promise<void> {
  const client = createServiceRoleClient();
  const { error } = await client
    .from("event_budget_items")
    .delete()
    .eq("id", itemId)
    .eq("event_id", eventId);
  if (error) throw error;
}

/** Each returns the line as it is after the change (new total, payments in order). */
export async function addBudgetPayment(eventId: string, itemId: string, input: BudgetPaymentInput): Promise<BudgetItem> {
  const client = createServiceRoleClient();
  // The (item_id, event_id) foreign key refuses a line of another event.
  const { error } = await client.from("event_budget_payments").insert({ item_id: itemId, event_id: eventId, ...input });
  if (error) {
    if (error.code === "23503") throw new Error(BUDGET_ITEM_GONE_ERROR);
    if (error.code === "BP050") throw new Error(BUDGET_PAYMENTS_FULL_ERROR);
    throw error;
  }
  return mustGetBudgetItem(eventId, itemId);
}

export async function updateBudgetPayment(
  eventId: string,
  itemId: string,
  paymentId: string,
  input: BudgetPaymentInput,
  loadedUpdatedAt?: string | null,
): Promise<BudgetItem> {
  const client = createServiceRoleClient();
  // The save lands only on the version the person loaded (checked in the same
  // statement); otherwise a StaleError carries the line as it is now.
  let query = client.from("event_budget_payments").update(input).eq("id", paymentId).eq("item_id", itemId).eq("event_id", eventId);
  if (loadedUpdatedAt) query = query.eq("updated_at", loadedUpdatedAt);
  const { data, error } = await query.select("id, updated_at");
  if (error) throw error;
  if (data.length === 0) {
    const { data: exists, error: existsError } = await client
      .from("event_budget_payments")
      .select("id")
      .eq("id", paymentId)
      .eq("item_id", itemId)
      .eq("event_id", eventId)
      .maybeSingle();
    if (existsError) throw existsError;
    if (!exists) throw new Error(BUDGET_PAYMENT_GONE_ERROR);
    throw new StaleError(await mustGetBudgetItem(eventId, itemId));
  }
  return mustGetBudgetItem(eventId, itemId);
}

export async function deleteBudgetPayment(eventId: string, itemId: string, paymentId: string): Promise<BudgetItem> {
  const client = createServiceRoleClient();
  const { error } = await client
    .from("event_budget_payments")
    .delete()
    .eq("id", paymentId)
    .eq("item_id", itemId)
    .eq("event_id", eventId);
  if (error) throw error;
  return mustGetBudgetItem(eventId, itemId);
}

export async function getBudgetSummary(eventId: string): Promise<BudgetSummary> {
  const client = createServiceRoleClient();
  const { data: event, error: eventError } = await client
    .from("events")
    .select("total_price, deposit_paid")
    .eq("id", eventId)
    .single();
  if (eventError) throw eventError;

  const items = await listBudgetItems(eventId);

  const venue: VenueBudgetLine = {
    estimated_amount: event.total_price,
    paid_amount: event.deposit_paid,
  };

  const totalEstimated =
    (venue.estimated_amount ?? 0) + items.reduce((sum, i) => sum + (i.estimated_amount ?? 0), 0);
  const totalPaid = (venue.paid_amount ?? 0) + items.reduce((sum, i) => sum + i.paid_amount, 0);

  return { venue, items, totalEstimated, totalPaid, remaining: totalEstimated - totalPaid };
}
