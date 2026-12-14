// The venue's finance rules for an event, shared by the edit form, the
// new-event wizard, the API schemas and lib/venue/events.ts. Pure: no imports,
// so client components and lib/api/schemas.ts can use it without pulling in
// the events module.

export const DEPOSIT_OVER_TOTAL_ERROR = "Капарот не може да биде поголем од вкупната цена.";

/** The form's check before saving finance: a deposit above the agreed price is a typing mistake. */
export function depositExceedsTotal(totalPrice: string, depositPaid: string): boolean {
  return totalPrice !== "" && depositPaid !== "" && Number(depositPaid) > Number(totalPrice);
}

export const PAID_BELOW_DEPOSIT_ERROR = "Платеното вкупно не може да биде помало од капарот.";

/** 0187: "Платено вкупно" includes the deposit, so it can't be less than it. */
export function paidBelowDeposit(amountPaid: string, depositPaid: string): boolean {
  return amountPaid !== "" && depositPaid !== "" && Number(amountPaid) < Number(depositPaid);
}
