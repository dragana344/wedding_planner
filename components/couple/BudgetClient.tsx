"use client";

import { Fragment, useState } from "react";
import { StaleSaveError, jsonOrThrow } from "@/lib/couple/client-utils";
import { BUDGET_CATEGORIES, getBudgetCategoryLabel, sortBudgetItems } from "@/lib/couple/budget-categories";
import { BUDGET_SUGGESTIONS, type BudgetSuggestion } from "@/lib/couple/budget-suggestions";
import type { BudgetItem, BudgetPayment, BudgetSummary } from "@/lib/couple/budget";
import { Icon } from "@/components/venue/shell/Icon";
import { SprigIcon } from "@/components/seating/couple-icons";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { formatDenExact as formatDen } from "@/lib/money";
import { countOf } from "@/lib/plural";
import { todayIn } from "@/lib/date";
import { DOT } from "@/lib/dot";
import "@/components/seating/couple-seating.css";
import "./BudgetClient.css";
import { useCanDelete, useReadOnly } from "@/components/shared/ReadOnlyContext";
import { confirmDelete } from "@/components/shared/ConfirmDelete";

interface ItemFormState {
  category: string;
  custom_label: string;
  name: string;
  estimated_amount: string;
  paid_amount: string;
  paid_by: string;
  payment_date: string;
  notes: string;
}

// "Друго" unless the couple picks a category; it can be changed later with "Измени".
const EMPTY_FORM: ItemFormState = {
  category: "other",
  custom_label: "",
  name: "",
  estimated_amount: "",
  paid_amount: "",
  paid_by: "",
  payment_date: "",
  notes: "",
};

function toInput(form: ItemFormState) {
  return {
    category: form.category,
    custom_label: form.category === "other" ? form.custom_label || null : null,
    name: form.name,
    estimated_amount: form.estimated_amount ? Number(form.estimated_amount) : null,
    paid_amount: form.paid_amount ? Number(form.paid_amount) : 0,
    paid_by: form.paid_by || null,
    payment_date: form.payment_date || null,
    notes: form.notes || null,
  };
}

/**
 * What "Измени" saves: the line's own fields and the version the form was
 * opened with (a save over someone else's newer change is refused). What is
 * paid is not part of it — that is the line's payments.
 */
function toEditInput(form: ItemFormState, updatedAt: string | null) {
  return {
    category: form.category,
    custom_label: form.category === "other" ? form.custom_label || null : null,
    name: form.name,
    estimated_amount: form.estimated_amount ? Number(form.estimated_amount) : null,
    notes: form.notes || null,
    ...(updatedAt ? { updated_at: updatedAt } : {}),
  };
}

/** One payment being added (paymentId null) or changed, under its line. */
interface PaymentFormState {
  itemId: string;
  paymentId: string | null;
  amount: string;
  paid_on: string;
  paid_by: string;
  note: string;
  /** The payment's `updated_at` when the form opened (null for a new one). */
  updatedAt: string | null;
}

/** "2027-06-12" → "12.06.2027". */
function dayText(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : iso;
}

/** The totals follow the lines: the venue's own line plus every item. */
function withItems(prev: BudgetSummary, items: BudgetItem[]): BudgetSummary {
  const totalEstimated = items.reduce((sum, i) => sum + (i.estimated_amount ?? 0), 0) + (prev.venue.estimated_amount ?? 0);
  const totalPaid = items.reduce((sum, i) => sum + i.paid_amount, 0) + (prev.venue.paid_amount ?? 0);
  return { ...prev, items, totalEstimated, totalPaid, remaining: totalEstimated - totalPaid };
}

/** paid/estimated as a 0-100 fill percentage for a row's mini bar. No
 * estimate recorded yet: full when anything was paid, otherwise empty —
 * there's no "percent of nothing" to show. */
function fillPercent(paid: number, estimated: number | null): number {
  if (estimated === null || estimated <= 0) return paid > 0 ? 100 : 0;
  return Math.min(100, Math.round((paid / estimated) * 100));
}

interface CategoryGroup {
  id: string;
  label: string;
  items: BudgetItem[];
  estimated: number;
  paid: number;
}

function buildCategoryGroups(items: BudgetItem[]): CategoryGroup[] {
  return BUDGET_CATEGORIES.map((c) => {
    const catItems = items.filter((i) => i.category === c.id);
    return {
      id: c.id,
      label: c.label,
      items: catItems,
      estimated: catItems.reduce((sum, i) => sum + (i.estimated_amount ?? 0), 0),
      paid: catItems.reduce((sum, i) => sum + i.paid_amount, 0),
    };
  }).filter((g) => g.items.length > 0);
}

function suggestionKey(category: string, name: string): string {
  return `${category}::${name.trim().toLowerCase()}`;
}

/**
 * Styled like the couple's Чеклиста/Распоред pages (couple-seating.css:
 * header, cs-card, cs-btn, --cs-* colours); BudgetClient.css only adds the
 * budget's own pieces (category rollup, add form, suggestions).
 */
export function BudgetClient({ initialSummary }: { initialSummary: BudgetSummary }) {
  const [summary, setSummary] = useState(initialSummary);
  // The read-only period after the event: no add form (the API refuses anyway).
  const readOnly = useReadOnly();
  const canDelete = useCanDelete();
  const [form, setForm] = useState<ItemFormState>(EMPTY_FORM);
  const [formOpen, setFormOpen] = useState(initialSummary.items.length === 0);
  const [suggestionsOpen, setSuggestionsOpen] = useState(initialSummary.items.length === 0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<ItemFormState>(EMPTY_FORM);
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [addingSuggestionId, setAddingSuggestionId] = useState<string | null>(null);
  // The `updated_at` the open "Измени" form started from (group D decision 3).
  const [editVersion, setEditVersion] = useState<string | null>(null);
  // Someone else saved the line being edited: their version, shown above the form.
  const [conflict, setConflict] = useState<{ item: BudgetItem; message: string } | null>(null);
  // Shown under the line it is about (the add form has its own `error`).
  const [itemError, setItemError] = useState<{ itemId: string; message: string } | null>(null);
  const [paymentsOpen, setPaymentsOpen] = useState<Set<string>>(new Set());
  const [paymentForm, setPaymentForm] = useState<PaymentFormState | null>(null);
  const [savingPayment, setSavingPayment] = useState(false);
  // Someone else saved the payment being edited: their line, shown above the form.
  const [paymentConflict, setPaymentConflict] = useState<{ itemId: string; paymentId: string; message: string; payment: BudgetPayment | null } | null>(null);

  function replaceItem(updated: BudgetItem) {
    setSummary((prev) => withItems(prev, sortBudgetItems(prev.items.map((i) => (i.id === updated.id ? updated : i)))));
  }

  function applyCreated(created: BudgetItem) {
    setSummary((prev) => ({
      ...prev,
      items: sortBudgetItems([...prev.items, created]),
      totalEstimated: prev.totalEstimated + (created.estimated_amount ?? 0),
      totalPaid: prev.totalPaid + created.paid_amount,
      remaining: prev.remaining + (created.estimated_amount ?? 0) - created.paid_amount,
    }));
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const created: BudgetItem = await jsonOrThrow(
        await fetch("/api/couple/budget", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toInput(form)),
        })
      );
      applyCreated(created);
      setExpandedCategories((prev) => new Set(prev).add(created.category));
      setForm(EMPTY_FORM);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа додавањето на ставката.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleAddSuggestion(suggestion: BudgetSuggestion) {
    setError(null);
    setAddingSuggestionId(suggestion.id);
    try {
      const created: BudgetItem = await jsonOrThrow(
        await fetch("/api/couple/budget", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            category: suggestion.category,
            custom_label: null,
            name: suggestion.name,
            estimated_amount: null,
            paid_amount: 0,
            paid_by: null,
            payment_date: null,
            notes: null,
          }),
        })
      );
      applyCreated(created);
      setExpandedCategories((prev) => new Set(prev).add(created.category));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа додавањето на предложената ставка.");
    } finally {
      setAddingSuggestionId(null);
    }
  }

  function startEdit(item: BudgetItem) {
    setEditingId(item.id);
    setEditVersion(item.updated_at ?? null);
    setConflict(null);
    setItemError(null);
    setEditForm({
      ...EMPTY_FORM,
      category: item.category,
      custom_label: item.custom_label ?? "",
      name: item.name,
      estimated_amount: item.estimated_amount?.toString() ?? "",
      notes: item.notes ?? "",
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setConflict(null);
    setItemError(null);
  }

  async function handleSaveEdit(itemId: string) {
    setItemError(null);
    try {
      const updated: BudgetItem = await jsonOrThrow(
        await fetch(`/api/couple/budget/${itemId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toEditInput(editForm, editVersion)),
        })
      );
      replaceItem(updated);
      setConflict(null);
      setEditingId(null);
    } catch (err) {
      if (err instanceof StaleSaveError) {
        // Someone else saved this line meanwhile. Their version goes into the
        // list and above the form; what was typed stays in the form, and the
        // next "Зачувај" applies it on top of the new version.
        const current = err.current as BudgetItem;
        replaceItem(current);
        setConflict({ item: current, message: err.message });
        setEditVersion(current.updated_at ?? null);
        return;
      }
      setItemError({ itemId, message: err instanceof Error ? err.message : "Не успеа ажурирањето на ставката." });
    }
  }

  async function handleDelete(itemId: string) {
    // One stray tap must not lose the line and everything paid for it.
    const item = summary.items.find((i) => i.id === itemId);
    if (!confirmDelete(item?.name, "ставката", "Плаќањата за неа исто така се бришат.")) return;
    setItemError(null);
    try {
      await jsonOrThrow(await fetch(`/api/couple/budget/${itemId}`, { method: "DELETE" }));
      setSummary((prev) => withItems(prev, prev.items.filter((i) => i.id !== itemId)));
    } catch (err) {
      setItemError({ itemId, message: err instanceof Error ? err.message : "Не успеа бришењето на ставката." });
    }
  }

  function togglePayments(itemId: string) {
    setPaymentsOpen((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  function startAddPayment(itemId: string) {
    setItemError(null);
    setPaymentConflict(null);
    setPaymentForm({ itemId, paymentId: null, amount: "", paid_on: todayIn(), paid_by: "", note: "", updatedAt: null });
  }

  function startEditPayment(payment: BudgetPayment) {
    setItemError(null);
    setPaymentConflict(null);
    setPaymentForm({
      itemId: payment.item_id,
      paymentId: payment.id,
      amount: payment.amount.toString(),
      paid_on: payment.paid_on ?? "",
      paid_by: payment.paid_by ?? "",
      note: payment.note ?? "",
      updatedAt: payment.updated_at ?? null,
    });
  }

  async function handleSavePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!paymentForm) return;
    const { itemId, paymentId } = paymentForm;
    setItemError(null);
    setSavingPayment(true);
    try {
      // The answer is the whole line: its payments in order and the new total.
      const updated: BudgetItem = await jsonOrThrow(
        await fetch(`/api/couple/budget/${itemId}/payments${paymentId ? `/${paymentId}` : ""}`, {
          method: paymentId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: Number(paymentForm.amount),
            paid_on: paymentForm.paid_on || null,
            paid_by: paymentForm.paid_by || null,
            note: paymentForm.note || null,
            ...(paymentId && paymentForm.updatedAt ? { updated_at: paymentForm.updatedAt } : {}),
          }),
        })
      );
      replaceItem(updated);
      setPaymentConflict(null);
      setPaymentForm(null);
    } catch (err) {
      if (paymentId && err instanceof StaleSaveError) {
        // Someone else saved this payment meanwhile. Their line goes into the
        // list and above the form; what was typed stays, and the next save
        // applies it on top of their version.
        const current = err.current as BudgetItem;
        const theirs = current.payments.find((p) => p.id === paymentId) ?? null;
        replaceItem(current);
        setPaymentConflict({ itemId, paymentId, message: err.message, payment: theirs });
        setPaymentForm((f) => (f && f.paymentId === paymentId ? { ...f, updatedAt: theirs?.updated_at ?? null } : f));
        return;
      }
      setItemError({ itemId, message: err instanceof Error ? err.message : "Не успеа зачувувањето на плаќањето." });
    } finally {
      setSavingPayment(false);
    }
  }

  async function handleDeletePayment(payment: BudgetPayment) {
    if (!confirmDelete(null, `плаќањето од ${formatDen(payment.amount)}`)) return;
    setItemError(null);
    try {
      const updated: BudgetItem = await jsonOrThrow(
        await fetch(`/api/couple/budget/${payment.item_id}/payments/${payment.id}`, { method: "DELETE" })
      );
      replaceItem(updated);
      if (paymentForm?.paymentId === payment.id) setPaymentForm(null);
    } catch (err) {
      setItemError({ itemId: payment.item_id, message: err instanceof Error ? err.message : "Не успеа бришењето на плаќањето." });
    }
  }

  function toggleCategory(categoryId: string) {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
  }

  const paidPct = summary.totalEstimated > 0 ? Math.round((summary.totalPaid / summary.totalEstimated) * 100) : 0;
  const remainingPct = Math.max(0, 100 - paidPct);
  const hasVenueLine = summary.venue.estimated_amount !== null || summary.venue.paid_amount !== null;
  const groups = buildCategoryGroups(summary.items);
  const allExpanded = groups.length > 0 && groups.every((g) => expandedCategories.has(g.id));
  const addedKeys = new Set(summary.items.map((i) => suggestionKey(i.category, i.name)));
  const suggestions = BUDGET_SUGGESTIONS.filter((s) => !addedKeys.has(suggestionKey(s.category, s.name)));

  function toggleAll() {
    setExpandedCategories(allExpanded ? new Set() : new Set(groups.map((g) => g.id)));
  }

  function renderPaymentForm(form: PaymentFormState) {
    const setField = (patch: Partial<PaymentFormState>) => setPaymentForm({ ...form, ...patch });
    return (
      <form onSubmit={handleSavePayment} className="bg-payment-form">
        {paymentConflict && form.paymentId === paymentConflict.paymentId ? (
          // Their version, so the two can be compared; the fields below still hold what was typed here.
          <div className="bg-conflict" role="alert">
            <p className="bg-conflict-title">{paymentConflict.message}</p>
            <p>
              {paymentConflict.payment
                ? `Сега е: ${formatDen(paymentConflict.payment.amount)}${
                    [paymentConflict.payment.paid_by, paymentConflict.payment.note].filter(Boolean).length
                      ? ` · ${[paymentConflict.payment.paid_by, paymentConflict.payment.note].filter(Boolean).join(DOT)}`
                      : ""
                  }`
                : "Плаќањето повеќе не постои."}
            </p>
            <p>Вашиот текст е подолу. „Зачувај плаќање“ го запишува врз новата верзија, „Откажи“ ја остава неа.</p>
          </div>
        ) : null}
        <input
          className="fld"
          type="number"
          min="0.01"
          step="0.01"
          required
          placeholder="Износ"
          aria-label="Износ на плаќањето"
          value={form.amount}
          onChange={(e) => setField({ amount: e.target.value })}
        />
        <input
          className="fld"
          type="date"
          aria-label="Датум на плаќањето"
          value={form.paid_on}
          onChange={(e) => setField({ paid_on: e.target.value })}
        />
        <input
          className="fld"
          placeholder="Кој платил"
          aria-label="Кој платил"
          maxLength={60}
          value={form.paid_by}
          onChange={(e) => setField({ paid_by: e.target.value })}
        />
        <input
          className="fld"
          placeholder="Белешка (опционално)"
          aria-label="Белешка за плаќањето"
          maxLength={200}
          value={form.note}
          onChange={(e) => setField({ note: e.target.value })}
        />
        <div className="bg-edit-actions">
          <button type="submit" disabled={savingPayment} className="cs-btn cs-btn-primary">
            {form.paymentId ? "Зачувај плаќање" : "Додади плаќање"}
          </button>
          <button type="button" onClick={() => { setPaymentForm(null); setPaymentConflict(null); }} className="cs-btn">
            Откажи
          </button>
        </div>
      </form>
    );
  }

  // The line's payments (0201): date, amount, who. Read-only after the event.
  function renderPayments(item: BudgetItem) {
    const form = paymentForm?.itemId === item.id ? paymentForm : null;
    return (
      <div className="bg-payments" role="group" aria-label={`Плаќања за ${item.name}`}>
        <p className="bg-payments-title">Плаќања</p>
        {item.payments.length === 0 ? <p className="bg-payments-empty">Сè уште нема плаќања.</p> : null}
        {item.payments.map((p) => {
          if (form?.paymentId === p.id) return <Fragment key={p.id}>{renderPaymentForm(form)}</Fragment>;
          const day = p.paid_on ? dayText(p.paid_on) : "без датум";
          return (
            <div key={p.id} className="bg-payment">
              <span className="bg-payment-day">{day}</span>
              <span className="bg-payment-amount">{formatDen(p.amount)}</span>
              <span className="bg-payment-who">{[p.paid_by, p.note].filter(Boolean).join(DOT)}</span>
              {canDelete ? (
                <span className="bg-item-actions">
                  {readOnly ? null : (
                    <button type="button" onClick={() => startEditPayment(p)} aria-label={`Измени плаќање од ${day}, ${formatDen(p.amount)}`} className="bg-action">
                      <Icon name="edit" size="sm" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeletePayment(p)}
                    aria-label={`Избриши плаќање од ${day}, ${formatDen(p.amount)}`}
                    className="bg-action bg-action-danger"
                  >
                    <Icon name="trash" size="sm" />
                  </button>
                </span>
              ) : null}
            </div>
          );
        })}
        {readOnly ? null : form && form.paymentId === null ? (
          renderPaymentForm(form)
        ) : (
          <button type="button" onClick={() => startAddPayment(item.id)} className="bg-action bg-payment-add">
            <Icon name="plus" size="sm" />
            Додади плаќање
          </button>
        )}
      </div>
    );
  }

  function renderItemRow(item: BudgetItem) {
    const rowError = itemError?.itemId === item.id ? <p className="cs-error">{itemError.message}</p> : null;
    if (editingId === item.id) {
      return (
        <div key={item.id} className="bg-edit-row">
          {conflict?.item.id === item.id ? (
            // Their version, so the two can be compared; the form below still holds what was typed here.
            <div className="bg-conflict" role="alert">
              <p className="bg-conflict-title">{conflict.message}</p>
              <p>
                Сега е: „{conflict.item.name}“ · проценето {conflict.item.estimated_amount !== null ? formatDen(conflict.item.estimated_amount) : "-"}
                {conflict.item.notes ? ` · ${conflict.item.notes}` : ""}
              </p>
              <p>Вашиот текст е подолу. „Зачувај“ го запишува врз новата верзија, „Откажи“ ја остава неа.</p>
            </div>
          ) : null}
          {rowError}
          <input className="fld" aria-label="Назив на ставката" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
          <select className="fld" aria-label="Категорија" value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}>
            {BUDGET_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            className="fld"
            placeholder="Проценет износ"
            aria-label="Проценет износ"
            type="number"
            min="0"
            step="0.01"
            value={editForm.estimated_amount}
            onChange={(e) => setEditForm({ ...editForm, estimated_amount: e.target.value })}
          />
          <textarea
            className="fld"
            placeholder="Белешки"
            aria-label="Белешки"
            value={editForm.notes}
            onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
          />
          <div className="bg-edit-actions">
            <button type="button" onClick={() => handleSaveEdit(item.id)} className="cs-btn cs-btn-primary">
              Зачувај
            </button>
            <button type="button" onClick={cancelEdit} className="cs-btn">
              Откажи
            </button>
          </div>
        </div>
      );
    }
    const pct = fillPercent(item.paid_amount, item.estimated_amount);
    const rest = item.estimated_amount !== null ? item.estimated_amount - item.paid_amount : null;
    const showPayments = paymentsOpen.has(item.id);
    return (
      <Fragment key={item.id}>
        <div className="bg-item">
          <div className="bg-item-main">
            <p className="bg-item-name">{item.category === "other" && item.custom_label ? item.custom_label : item.name}</p>
            <div className="bg-row-track">
              <span style={{ width: `${pct}%` }} />
            </div>
          </div>
          <span className="bg-item-amount">
            Платено {formatDen(item.paid_amount)} од {item.estimated_amount !== null ? formatDen(item.estimated_amount) : "-"}
            {rest !== null ? (
              <span className="bg-item-rest">{rest >= 0 ? `Преостанато ${formatDen(rest)}` : `Преплатено за ${formatDen(-rest)}`}</span>
            ) : null}
          </span>
          <div className="bg-item-actions">
            <button type="button" onClick={() => togglePayments(item.id)} aria-expanded={showPayments} aria-label={`Плаќања за ${item.name}`} className="bg-action">
              Плаќања ({item.payments.length})
            </button>
            {readOnly ? null : (
              <>
                <span className="bg-action-div" aria-hidden />
                <button type="button" onClick={() => startEdit(item)} aria-label={`Измени ${item.name}`} className="bg-action">
                  <Icon name="edit" size="sm" />
                  Измени
                </button>
              </>
            )}
            {canDelete ? (
              <>
                <span className="bg-action-div" aria-hidden />
                <button type="button" onClick={() => handleDelete(item.id)} aria-label={`Избриши ${item.name}`} className="bg-action bg-action-danger">
                  <Icon name="trash" size="sm" />
                  Избриши
                </button>
              </>
            ) : null}
          </div>
        </div>
        {rowError}
        {showPayments ? renderPayments(item) : null}
      </Fragment>
    );
  }

  return (
    <div className="cs-page bg">
      <CoupleHeader title="Буџет" subtitle="Следете ги трошоците на вашиот настан" />

      <section className="cs-card bg-progress" aria-label="Преглед на буџетот">
        <SprigIcon className="bg-progress-sprig" />
        <p className="bg-eyebrow">Преглед на буџетот</p>
        <div className="bg-progress-row">
          <p className="bg-score">
            <span className="bg-score-num">{formatDen(summary.totalEstimated)}</span>
            <span className="bg-score-lab">вкупен буџет</span>
          </p>
          <p className="bg-secondary">
            <span className="bg-secondary-num">{formatDen(summary.totalPaid)}</span>
            <span className="bg-score-lab">
              платено <b>{paidPct}%</b>
            </span>
          </p>
          <p className="bg-secondary">
            <span className="bg-secondary-num">{formatDen(Math.abs(summary.remaining))}</span>
            <span className="bg-score-lab">
              {summary.remaining >= 0 ? (
                <>
                  преостанато <b>{remainingPct}%</b>
                </>
              ) : summary.totalEstimated > 0 ? (
                "преплатено"
              ) : (
                "платено без проценка"
              )}
            </span>
          </p>
        </div>
        <div role="img" aria-label={`Буџет: платено ${paidPct}%, преостанато ${remainingPct}%`} className="bg-bar">
          <span style={{ width: `${Math.min(100, paidPct)}%` }} />
        </div>
      </section>

      <div className="bg-grid">
        <section className="cs-card bg-categories" aria-labelledby="bg-cat-h">
          <div className="bg-card-head">
            <h2 id="bg-cat-h" className="bg-card-title">
              Трошоци по категории
            </h2>
            <span className="bg-muted">
              {countOf(summary.items.length, "ставка", "ставки")}
            </span>
          </div>

          {hasVenueLine ? (
            <div className="bg-row bg-row-fixed">
              <div className="bg-row-main">
                <p className="bg-item-name">Локал</p>
                <div className="bg-row-track">
                  <span style={{ width: `${fillPercent(summary.venue.paid_amount ?? 0, summary.venue.estimated_amount)}%` }} />
                </div>
              </div>
              <span className="bg-item-amount">
                {summary.venue.paid_amount !== null ? formatDen(summary.venue.paid_amount) : "-"} од{" "}
                {summary.venue.estimated_amount !== null ? formatDen(summary.venue.estimated_amount) : "-"}
              </span>
              <span className="bg-pill bg-pill-fixed">Фиксно</span>
            </div>
          ) : null}

          {groups.length === 0 && !hasVenueLine ? <p className="bg-empty">Сè уште нема додадени ставки.</p> : null}

          {groups.map((group) => {
            const isOpen = expandedCategories.has(group.id);
            const pct = fillPercent(group.paid, group.estimated);
            return (
              <div key={group.id} className="bg-row">
                <button type="button" className="bg-cat-head" onClick={() => toggleCategory(group.id)} aria-expanded={isOpen}>
                  <span className="bg-row-main">
                    <span className="bg-cat-name">{group.label}</span>
                    <span className="bg-row-track">
                      <span style={{ width: `${pct}%` }} />
                    </span>
                  </span>
                  <span className="bg-item-amount">
                    {formatDen(group.paid)} од {formatDen(group.estimated)}
                  </span>
                  <span className="bg-pill">{pct}%</span>
                  <Icon name="down" size="sm" className="bg-caret" />
                </button>
                {isOpen ? <div className="bg-cat-items">{group.items.map(renderItemRow)}</div> : null}
              </div>
            );
          })}

          {groups.length > 0 ? (
            <button type="button" className="bg-toggle-all" onClick={toggleAll}>
              {allExpanded ? "Собери ги сите ставки" : `Види ги сите ставки (${summary.items.length})`}
              <Icon name="down" size="sm" />
            </button>
          ) : null}
        </section>

        <div className="bg-side">
          <section className="cs-card bg-add" hidden={readOnly}>
            <h2 className="bg-card-head">
              <button
                type="button"
                className="bg-add-toggle"
                onClick={() => setFormOpen((v) => !v)}
                aria-expanded={formOpen}
                aria-label={formOpen ? "Сокриј ја формата за нова ставка" : "Прикажи ја формата за нова ставка"}
              >
                <Icon name="plus" size="sm" />
                <span className="bg-card-title">Додади ставка</span>
                <Icon name="down" size="sm" className="bg-caret" />
              </button>
            </h2>
            {formOpen ? (
              <form onSubmit={handleAdd} className="bg-add-form">
                <div className="bg-form-span2">
                  <label className="lab-s" htmlFor="budget-name">
                    Име на ставка
                  </label>
                  <input
                    id="budget-name"
                    className="fld"
                    placeholder="пр. Торта"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    required
                  />
                </div>
                <div className="bg-form-span2">
                  <label className="lab-s" htmlFor="budget-category">
                    Категорија
                  </label>
                  <select id="budget-category" className="fld" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {BUDGET_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="lab-s" htmlFor="budget-estimated">
                    Проценет износ
                  </label>
                  <input
                    id="budget-estimated"
                    className="fld"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.estimated_amount}
                    onChange={(e) => setForm({ ...form, estimated_amount: e.target.value })}
                  />
                </div>
                <div>
                  <label className="lab-s" htmlFor="budget-paid">
                    Платено досега
                  </label>
                  <input id="budget-paid" className="fld" type="number" min="0" step="0.01" value={form.paid_amount} onChange={(e) => setForm({ ...form, paid_amount: e.target.value })} />
                </div>
                <div>
                  <label className="lab-s" htmlFor="budget-paid-by">
                    Платено од
                  </label>
                  <input
                    id="budget-paid-by"
                    className="fld"
                    placeholder="Име или фирма"
                    maxLength={60}
                    value={form.paid_by}
                    onChange={(e) => setForm({ ...form, paid_by: e.target.value })}
                  />
                </div>
                <div>
                  <label className="lab-s" htmlFor="budget-payment-date">
                    Датум на плаќање
                  </label>
                  <input
                    id="budget-payment-date"
                    className="fld"
                    type="date"
                    value={form.payment_date}
                    onChange={(e) => setForm({ ...form, payment_date: e.target.value })}
                  />
                </div>
                <div className="bg-form-wide">
                  <label className="lab-s" htmlFor="budget-notes">
                    Белешки (опционално)
                  </label>
                  <textarea
                    id="budget-notes"
                    className="fld"
                    placeholder="Дополнителни информации..."
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                </div>
                {error ? (
                  <p className="cs-error bg-form-span2">{error}</p>
                ) : null}
                <button type="submit" disabled={isSubmitting} className="cs-btn cs-btn-primary bg-submit bg-form-span2">
                  {isSubmitting ? "Се додава..." : "Додади ставка"}
                </button>
              </form>
            ) : null}
          </section>

          <section className="cs-card bg-suggestions" hidden={readOnly}>
            <h2 className="bg-card-head">
              <button
                type="button"
                className="bg-add-toggle"
                onClick={() => setSuggestionsOpen((v) => !v)}
                aria-expanded={suggestionsOpen}
              >
                <span className="bg-card-title">Предложени ставки</span>
                <span className="bg-muted">({suggestions.length})</span>
                <Icon name="down" size="sm" className="bg-caret" />
              </button>
            </h2>
            {!suggestionsOpen ? null : suggestions.length === 0 ? (
              <p className="bg-empty">Ги додадовте сите предложени ставки.</p>
            ) : (
              <div className="bg-suggest-grid">
              {suggestions.map((s) => (
                <div key={s.id} className="bg-suggestion-row">
                  <div>
                    <p className="bg-suggestion-name">{s.name}</p>
                    <p className="bg-suggestion-category">{getBudgetCategoryLabel(s.category)}</p>
                  </div>
                  <button
                    type="button"
                    className="bg-suggestion-check"
                    aria-label={`Додади ${s.name}`}
                    disabled={addingSuggestionId === s.id}
                    onClick={() => handleAddSuggestion(s)}
                  >
                    <Icon name="plus" size="sm" />
                  </button>
                </div>
              ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
