import { BILLING_STATUS_LABELS, type BillingStatus } from "@/lib/admin/billing";

const PILL_CLASS: Record<BillingStatus, string> = { none: "p-info", paid: "p-ok", soon: "p-warn", overdue: "p-bad" };

/** Платено / Наскоро истекува / Задоцнето / Нема евидентирано плаќање (decision 1). */
export function BillingStatusPill({ status }: { status: BillingStatus }) {
  if (status === "none") return <span className="muted">Нема уплата</span>;
  return <span className={`pill ${PILL_CLASS[status]}`}>{BILLING_STATUS_LABELS[status]}</span>;
}
