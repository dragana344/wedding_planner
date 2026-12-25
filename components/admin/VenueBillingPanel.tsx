"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import type { VenuePaymentRow } from "@/lib/admin/queries";
import { BILLING_PERIOD_LABELS, billingStatus, defaultPaymentPeriod, type BillingPeriod } from "@/lib/admin/billing";
import { addVenuePayment, deleteVenuePayment, setVenueBilling, updateVenuePayment } from "@/app/admin/(panel)/venues/actions";
import { BillingStatusPill } from "@/components/admin/BillingStatusPill";
import { confirmDelete } from "@/components/shared/ConfirmDelete";
import { formatVenueDatePadded } from "@/lib/date";
import { formatDenExact } from "@/lib/money";

type ActionResult = { ok: boolean; error?: string };

/** "2026-12-02" → "02.12.2026". */
const fmt = (isoDate: string) => formatVenueDatePadded(isoDate);

/**
 * Manual billing (group E decision 1): the billing period, the "paid until"
 * date and the payments the admin records by hand. A payment whose period
 * ends later moves "paid until" there (0205); editing it to end earlier or
 * deleting it moves "paid until" back to the latest payment left, when it
 * stood on that payment's end (0208).
 */
export function VenueBillingPanel({
  venueId,
  billingPeriod,
  paidUntil,
  payments,
  today,
}: {
  venueId: string;
  billingPeriod: BillingPeriod;
  paidUntil: string | null;
  payments: VenuePaymentRow[];
  /** Skopje "YYYY-MM-DD", from the server, so the status matches the admin home. */
  today: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Outlives the settings form, which starts over (key) after each refresh.
  const [settingsSaved, setSettingsSaved] = useState(false);
  const status = billingStatus(paidUntil, today);

  async function remove(p: VenuePaymentRow) {
    if (!confirmDelete(null, `плаќањето од ${formatDenExact(p.amount)} (${fmt(p.receivedOn)})`, "„Платено до“ се враќа на последното преостанато плаќање.")) return;
    setError(null);
    setDeleting(p.id);
    const result = await deleteVenuePayment({ venueId, paymentId: p.id }).catch(() => ({ ok: false, error: "Акцијата не успеа. Обидете се повторно." }));
    setDeleting(null);
    if (result.ok) router.refresh();
    else setError(result.error ?? "Акцијата не успеа.");
  }

  return (
    <div className="panel-b">
      <p style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", margin: "0 0 12px" }}>
        <BillingStatusPill status={status} />
        {paidUntil ? <span>Платено до {fmt(paidUntil)}</span> : null}
      </p>

      {/* Keyed on the saved values: after a refresh (a payment may have moved
          "paid until") the form shows them, never a stale date it would save back. */}
      <BillingSettingsForm
        key={`${billingPeriod}|${paidUntil ?? ""}`}
        venueId={venueId}
        billingPeriod={billingPeriod}
        paidUntil={paidUntil}
        saved={settingsSaved}
        onEdit={() => setSettingsSaved(false)}
        onSaved={() => {
          setSettingsSaved(true);
          router.refresh();
        }}
      />

      <h3 className="lab-s" style={{ margin: "20px 0 8px" }}>
        Плаќања
      </h3>
      {payments.length === 0 ? (
        <p className="muted">Нема евидентирани плаќања.</p>
      ) : (
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Примено</th>
              <th>Износ</th>
              <th>Период</th>
              <th>Белешка</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {payments.map((p) =>
              editing === p.id ? (
                <tr key={p.id}>
                  <td colSpan={5}>
                    <PaymentForm
                      initial={{ receivedOn: p.receivedOn, amount: String(p.amount), periodFrom: p.periodFrom, periodTo: p.periodTo, note: p.note ?? "" }}
                      submitLabel="Зачувај"
                      onSubmit={(v) => updateVenuePayment({ venueId, paymentId: p.id, ...v })}
                      onDone={() => {
                        setEditing(null);
                        router.refresh();
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={p.id}>
                  <td data-label="Примено" className="tc-main">{fmt(p.receivedOn)}</td>
                  <td data-label="Износ">{formatDenExact(p.amount)}</td>
                  <td data-label="Период">
                    {fmt(p.periodFrom)} – {fmt(p.periodTo)}
                  </td>
                  <td data-label="Белешка">{p.note ?? "-"}</td>
                  <td>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button type="button" className="btn btn-ghost" onClick={() => setEditing(p.id)}>
                        Измени
                      </button>
                      <button type="button" className="btn btn-ghost" style={{ color: "var(--bad)" }} disabled={deleting === p.id} onClick={() => void remove(p)}>
                        Избриши
                      </button>
                    </div>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
      {error ? <p className="auth-error">{error}</p> : null}

      {adding ? (
        <PaymentForm
          initial={(() => {
            const period = defaultPaymentPeriod(paidUntil, billingPeriod, today);
            return { receivedOn: today, amount: "", periodFrom: period.from, periodTo: period.to, note: "" };
          })()}
          submitLabel="Додај плаќање"
          onSubmit={(v) => addVenuePayment({ venueId, ...v })}
          onDone={() => {
            setAdding(false);
            router.refresh();
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button type="button" className="btn btn-gold" style={{ marginTop: 12 }} onClick={() => setAdding(true)}>
          Додај плаќање
        </button>
      )}
    </div>
  );
}

function BillingSettingsForm({
  venueId,
  billingPeriod,
  paidUntil,
  saved,
  onEdit,
  onSaved,
}: {
  venueId: string;
  billingPeriod: BillingPeriod;
  paidUntil: string | null;
  saved: boolean;
  onEdit: () => void;
  onSaved: () => void;
}) {
  const [period, setPeriod] = useState<BillingPeriod>(billingPeriod);
  const [until, setUntil] = useState(paidUntil ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    // "Paid until" only when the admin changed it here: otherwise the server keeps its own value.
    const changedUntil = until !== (paidUntil ?? "");
    const result: ActionResult = await setVenueBilling({
      venueId,
      billingPeriod: period,
      ...(changedUntil ? { paidUntil: until || null } : {}),
    }).catch(() => ({
      ok: false,
      error: "Акцијата не успеа. Обидете се повторно.",
    }));
    setPending(false);
    if (result.ok) onSaved();
    else setError(result.error ?? "Акцијата не успеа.");
  }
  const status = error ?? (saved ? "Зачувано." : null);

  return (
    <form onSubmit={submit} className="adm-inline-form" style={{ display: "flex", gap: "8px 16px", alignItems: "end", flexWrap: "wrap" }}>
      <div>
        <label className="lab-s" htmlFor="billing-period">
          Период на плаќање
        </label>
        <select id="billing-period" className="fld" value={period} onChange={(e) => {
            setPeriod(e.target.value as BillingPeriod);
            onEdit();
          }}
          disabled={pending}
        >
          {(Object.keys(BILLING_PERIOD_LABELS) as BillingPeriod[]).map((p) => (
            <option key={p} value={p}>
              {BILLING_PERIOD_LABELS[p]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="lab-s" htmlFor="billing-paid-until">
          Платено до
        </label>
        <input
          id="billing-paid-until"
          type="date"
          className="fld"
          value={until}
          onChange={(e) => {
            setUntil(e.target.value);
            onEdit();
          }}
          disabled={pending}
        />
      </div>
      <button type="submit" className="btn btn-ghost" disabled={pending}>
        Зачувај
      </button>
      {status ? <span className="muted"> {status}</span> : null}
    </form>
  );
}

type PaymentValues = { receivedOn: string; amount: number; periodFrom: string; periodTo: string; note: string };

function PaymentForm({
  initial,
  submitLabel,
  onSubmit,
  onDone,
  onCancel,
}: {
  initial: { receivedOn: string; amount: string; periodFrom: string; periodTo: string; note: string };
  submitLabel: string;
  onSubmit: (v: PaymentValues) => Promise<ActionResult>;
  onDone: () => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const [v, setV] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof initial) => (e: React.ChangeEvent<HTMLInputElement>) => setV((old) => ({ ...old, [key]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const result = await onSubmit({ ...v, amount: Number(v.amount.replace(",", ".")) }).catch(() => ({
      ok: false,
      error: "Акцијата не успеа. Обидете се повторно.",
    }));
    setPending(false);
    if (result.ok) onDone();
    else setError(result.error ?? "Акцијата не успеа.");
  }

  return (
    <form onSubmit={submit} className="adm-inline-form" style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap", marginTop: 12 }}>
      <div>
        <label className="lab-s" htmlFor={`${uid}-received`}>
          Примено на
        </label>
        <input id={`${uid}-received`} type="date" className="fld" value={v.receivedOn} onChange={set("receivedOn")} required disabled={pending} />
      </div>
      <div>
        <label className="lab-s" htmlFor={`${uid}-amount`}>
          Износ (ден)
        </label>
        <input
          id={`${uid}-amount`}
          type="number"
          inputMode="decimal"
          min="0.01"
          step="0.01"
          className="fld"
          value={v.amount}
          onChange={set("amount")}
          required
          disabled={pending}
        />
      </div>
      <div>
        <label className="lab-s" htmlFor={`${uid}-from`}>
          Период од
        </label>
        <input id={`${uid}-from`} type="date" className="fld" value={v.periodFrom} onChange={set("periodFrom")} required disabled={pending} />
      </div>
      <div>
        <label className="lab-s" htmlFor={`${uid}-to`}>
          Период до
        </label>
        <input id={`${uid}-to`} type="date" className="fld" value={v.periodTo} onChange={set("periodTo")} required disabled={pending} />
      </div>
      <div style={{ flex: "1 1 200px" }}>
        <label className="lab-s" htmlFor={`${uid}-note`}>
          Белешка
        </label>
        <input id={`${uid}-note`} className="fld" value={v.note} onChange={set("note")} maxLength={200} disabled={pending} style={{ width: "100%" }} />
      </div>
      <div className="adm-form-end">
        <button type="submit" className="btn btn-gold" disabled={pending}>
          {submitLabel}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={pending}>
          Откажи
        </button>
      </div>
      {error ? <p className="auth-error" style={{ flexBasis: "100%" }}>{error}</p> : null}
    </form>
  );
}
