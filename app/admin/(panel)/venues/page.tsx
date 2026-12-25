import { requireAdmin } from "@/lib/admin/guard";
import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";
import { listPlans, listVenues } from "@/lib/admin/queries";
import { parseVenueFilters, type RawParams } from "@/lib/admin/list-filters";
import { formatVenueDatePadded, todayIn } from "@/lib/date";
import { billingStatus } from "@/lib/admin/billing";
import { RESTRICTION_LABELS } from "@/lib/venue/restriction";
import { BillingStatusPill } from "@/components/admin/BillingStatusPill";
import { AddPanel } from "@/components/shared/AddPanel";
import { CreateVenueForm } from "@/components/admin/CreateVenueForm";
import { getVenuesStorageTotals } from "@/lib/admin/storage";
import { formatStorage } from "@/lib/admin/inspect-format";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";

export default async function VenuesPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  await requireAdmin({ page: true });
  const { q, planId: plan } = parseVenueFilters(await searchParams);
  const [venues, plans] = await Promise.all([listVenues({ q, planId: plan }), listPlans()]);
  // One call for the listed venues (0208). A failed read shows "—", never an error page.
  const storage = await getVenuesStorageTotals(venues.map((v) => v.id)).catch((err: unknown) => {
    log("error", "admin_venues_storage_failed", errorFields(err));
    return null;
  });
  const today = todayIn();
  return (
    <div className="wrap">
      <AddPanel title="Нов локал">
        <CreateVenueForm plans={plans.map((p) => ({ id: p.id, name: p.name, isDefault: p.isDefault }))} />
      </AddPanel>

      <form className="bar" aria-label="Филтер на локали">
        <div className="search">
          <Icon name="search" size="sm" />
          <input type="search" name="q" defaultValue={q} placeholder="Пребарај локал" aria-label="Пребарај локал" />
        </div>
        <select className="fld" name="plan" defaultValue={plan ?? ""} aria-label="Ниво">
          <option value="">Сите нивоа</option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button className="btn btn-ghost" type="submit">
          Филтрирај
        </button>
      </form>

      <section className="panel">
        {venues.length === 0 ? (
          <p className="s1-empty">Нема локали што одговараат на филтерот.</p>
        ) : (
          <table className="s1-tbl s1-cards">
            <thead>
              <tr>
                <th>Локал</th>
                <th>Ниво</th>
                <th>Регистриран</th>
                <th>Вработени</th>
                <th>Настани</th>
                <th>Последна најава</th>
                <th>Простор</th>
                <th>Плаќање</th>
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {venues.map((v) => (
                <tr key={v.id}>
                  <td data-label="Локал" className="tc-main">
                    <Link href={`/admin/venues/${v.id}`}>{v.name}</Link>
                  </td>
                  <td data-label="Ниво">{v.planName}</td>
                  <td data-label="Регистриран">{formatVenueDatePadded(v.createdAt)}</td>
                  <td data-label="Вработени">{v.staffCount}</td>
                  <td data-label="Настани">{v.eventCount}</td>
                  <td data-label="Последна најава">{v.lastSignInAt ? formatVenueDatePadded(v.lastSignInAt) : "-"}</td>
                  <td data-label="Простор">{storage ? formatStorage(storage.get(v.id) ?? 0) : "-"}</td>
                  <td data-label="Плаќање">
                    <BillingStatusPill status={billingStatus(v.paidUntil, today)} />
                  </td>
                  <td data-label="Статус">{v.restriction === "none" ? "Активен" : RESTRICTION_LABELS[v.restriction]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
