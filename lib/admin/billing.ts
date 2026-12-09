import { addDaysToIso } from "@/lib/date";
import { addMonths } from "@/lib/couple/access";

// Manual billing (group E decision 1, migration 0205): the admin records each
// payment by hand; a venue's "paid until" date decides its status. Nothing
// happens to the venue on its own — the admin home lists the ones running
// out and the overdue ones. Client-safe (the billing card uses it too).

export type BillingPeriod = "monthly" | "yearly";
export type BillingStatus = "none" | "paid" | "soon" | "overdue";

export const BILLING_PERIOD_LABELS: Record<BillingPeriod, string> = { monthly: "Месечно", yearly: "Годишно" };

export const BILLING_STATUS_LABELS: Record<BillingStatus, string> = {
  none: "Нема евидентирано плаќање",
  paid: "Платено",
  soon: "Наскоро истекува",
  overdue: "Задоцнето",
};

/** "Наскоро истекува": paid until within this many days (today included). */
export const BILLING_SOON_DAYS = 7;

/**
 * A venue's status on `today` (Skopje "YYYY-MM-DD"): no paid-until yet is
 * not overdue; a date already passed is; within BILLING_SOON_DAYS is soon.
 */
export function billingStatus(paidUntil: string | null, today: string): BillingStatus {
  if (!paidUntil) return "none";
  const until = paidUntil.slice(0, 10);
  if (until < today) return "overdue";
  if (until <= addDaysToIso(today, BILLING_SOON_DAYS)) return "soon";
  return "paid";
}

/**
 * The period a new payment covers by default: from the day after paid-until
 * (or today, when nothing is paid or it lapsed) to one month / one year later.
 */
export function defaultPaymentPeriod(paidUntil: string | null, period: BillingPeriod, today: string): { from: string; to: string } {
  const after = paidUntil ? addDaysToIso(paidUntil.slice(0, 10), 1) : today;
  const from = after < today ? today : after;
  return { from, to: addDaysToIso(addMonths(from, period === "yearly" ? 12 : 1), -1) };
}
