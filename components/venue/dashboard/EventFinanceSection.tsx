"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useState } from "react";
import { PrivateLoading, type PrivateDetailsState } from "./EventPrivateLoading";
import { PriceCalculator, type PerGuestPrice } from "@/components/venue/events/PriceCalculator";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { sentMeals } from "@/lib/menu-numbers";
import { updateEventFinanceViaApi } from "@/lib/venue/events-client";
import type { EventDetail } from "@/lib/venue/events";
import { DEPOSIT_OVER_TOTAL_ERROR, PAID_BELOW_DEPOSIT_ERROR, depositExceedsTotal, paidBelowDeposit } from "@/lib/venue/event-finance";
import { priceComparison, totalMatchesPerGuest } from "@/lib/venue/price";
import { errorMessage } from "@/lib/venue/user-error";

/**
 * The finance fieldset of the event window: money fields, the calculator's
 * per-guest price, the contracted-vs-final line, save and error. Always
 * mounted by the host (it renders nothing without a manager login), so typed
 * values survive the login or the private details changing.
 */
export function EventFinanceSection({
  event,
  guestCount,
  privateDetails,
  onChanged,
}: {
  event: EventDetail;
  /** The window's guest-count field, as typed: the calculator multiplies by it. */
  guestCount: string;
  privateDetails: PrivateDetailsState;
  onChanged: () => void;
}) {
  const { managerName, token: managerToken } = useManagerElevation();
  const canEdit = Boolean(managerName);
  const readOnly = useReadOnly();
  const [totalPrice, setTotalPrice] = useState(event.total_price !== null ? String(event.total_price) : "");
  const [depositPaid, setDepositPaid] = useState(event.deposit_paid !== null ? String(event.deposit_paid) : "");
  // 0187: everything received so far, the deposit included (empty: only the deposit).
  const [amountPaid, setAmountPaid] = useState(event.amount_paid != null ? String(event.amount_paid) : "");
  // 0182: the calculator's per-guest price behind the total, if it was priced that way.
  const [perGuest, setPerGuest] = useState<PerGuestPrice | null>(
    event.price_per_guest != null && event.contracted_guests != null ? { price: Number(event.price_per_guest), guests: event.contracted_guests } : null,
  );
  const [isSavingFinance, setIsSavingFinance] = useState(false);
  const [financeError, setFinanceError] = useState<string | null>(null);

  // 0182: contracted vs final, from what is saved; final = the latest numbers' meals (estimate included,
  // marked), else the confirmed guests' meals. Children eating no meal are shown apart, not priced.
  const latestNumbers = event.menuNumbers.latest;
  const priceLine = priceComparison({
    perGuest: event.price_per_guest,
    contractedGuests: event.contracted_guests,
    finalMeals: latestNumbers
      ? sentMeals(latestNumbers)
      : event.confirmed_people != null
        ? event.confirmed_people - (event.confirmed_no_meal ?? 0)
        : null,
    estimated: latestNumbers?.estimate?.total ?? 0,
    noMeal: latestNumbers ? (latestNumbers.numbers.noMeal ?? 0) : (event.confirmed_no_meal ?? 0),
  });

  async function handleSaveFinance(e: React.FormEvent) {
    e.preventDefault();
    setFinanceError(null);
    if (depositExceedsTotal(totalPrice, depositPaid)) {
      setFinanceError(DEPOSIT_OVER_TOTAL_ERROR);
      return;
    }
    if (paidBelowDeposit(amountPaid, depositPaid)) {
      setFinanceError(PAID_BELOW_DEPOSIT_ERROR);
      return;
    }
    setIsSavingFinance(true);
    try {
      const total = totalPrice === "" ? null : Number(totalPrice);
      // A total typed over the calculator's no longer is price × guests: no per-guest comparison then.
      const keep = perGuest !== null && totalMatchesPerGuest(total, perGuest.price, perGuest.guests);
      await updateEventFinanceViaApi(event.id, {
        total_price: total,
        deposit_paid: depositPaid === "" ? null : Number(depositPaid),
        amount_paid: amountPaid === "" ? null : Number(amountPaid),
        price_per_guest: keep ? perGuest.price : null,
        contracted_guests: keep ? perGuest.guests : null,
      }, managerToken);
      onChanged();
    } catch (err) {
      setFinanceError(errorMessage(err, "Не успеа зачувувањето на финансиите. Обидете се повторно."));
    } finally {
      setIsSavingFinance(false);
    }
  }

  if (!canEdit) return null;
  return (
    <fieldset className="ev-fieldset">
      <legend className="lab-s">Финансии</legend>
      {!privateDetails.loaded ? (
        <PrivateLoading failed={privateDetails.failed} onRetry={privateDetails.onRetry} />
      ) : (
        <form onSubmit={handleSaveFinance}>
          <fieldset disabled={!canEdit || readOnly} style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
            <div className="ev-form-grid">
              <div className="ev-field">
                <label className="lab-s" htmlFor="edit-total-price">
                  Вкупна цена (МКД)
                </label>
                <input
                  id="edit-total-price"
                  className="fld"
                  type="number"
                  min={0}
                  step="0.01"
                  value={totalPrice}
                  onChange={(e) => setTotalPrice(e.target.value)}
                />
                <div style={{ marginTop: 6 }}>
                  <PriceCalculator
                    guestCount={Number(guestCount) || 0}
                    onApply={(value, calc) => {
                      setTotalPrice(String(value));
                      setPerGuest(calc ?? null);
                    }}
                  />
                </div>
                {priceLine ? (
                  <p className="ev-hint" data-testid="price-comparison" style={{ marginTop: 6 }}>
                    {priceLine}
                  </p>
                ) : null}
              </div>
              <div className="ev-field">
                <label className="lab-s" htmlFor="edit-deposit-paid">
                  Платен капар (МКД)
                </label>
                <input
                  id="edit-deposit-paid"
                  className="fld"
                  type="number"
                  min={0}
                  step="0.01"
                  value={depositPaid}
                  onChange={(e) => setDepositPaid(e.target.value)}
                />
              </div>
              <div className="ev-field">
                <label className="lab-s" htmlFor="edit-amount-paid">
                  Платено вкупно (МКД)
                </label>
                <input
                  id="edit-amount-paid"
                  className="fld"
                  type="number"
                  min={0}
                  step="0.01"
                  value={amountPaid}
                  placeholder={depositPaid || undefined}
                  onChange={(e) => setAmountPaid(e.target.value)}
                />
                <p className="ev-hint" style={{ margin: "4px 0 0" }}>
                  Со капарот. Празно: платен е само капарот.
                </p>
              </div>
            </div>
          </fieldset>
          {financeError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "0 0 10px" }}>{financeError}</p> : null}
          {!canEdit || readOnly ? null : (
            <button type="submit" className="btn btn-ghost" disabled={isSavingFinance}>
              {isSavingFinance ? "Се зачувува..." : "Зачувај финансии"}
            </button>
          )}
        </form>
      )}
    </fieldset>
  );
}
