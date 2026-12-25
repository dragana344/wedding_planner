import { requireAdmin } from "@/lib/admin/guard";
import { FilterBar } from "@/components/admin/FilterBar";
import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";
import { listEvents, listVenueNames } from "@/lib/admin/queries";
import { parseEventFilters, type RawParams } from "@/lib/admin/list-filters";
import { formatVenueDatePadded, todayIn } from "@/lib/date";

export const dynamic = "force-dynamic";

const STATUSES: { value: string; label: string }[] = [
  { value: "preparation", label: "Подготовка" },
  { value: "confirmed", label: "Потврден" },
  { value: "in_progress", label: "Во тек" },
  { value: "completed", label: "Завршен" },
  { value: "cancelled", label: "Откажан" },
];

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<RawParams>;
}) {
  await requireAdmin({ page: true });
  const { venueId: venue, from, to, status } = parseEventFilters(await searchParams);
  const [events, venues] = await Promise.all([listEvents({ venueId: venue, from, to, status }), listVenueNames()]);
  const today = todayIn();
  return (
    <div className="wrap">
      <FilterBar activeCount={[venue, from, to, status].filter(Boolean).length}>
        <form className="bar" aria-label="Филтер на настани">
          <select className="fld" name="venue" defaultValue={venue ?? ""} aria-label="Локал">
            <option value="">Сите локали</option>
            {venues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <label className="fbar-date">
            <span>Од</span>
            <input type="date" className="fld" name="from" defaultValue={from} aria-label="Од датум" />
          </label>
          <label className="fbar-date">
            <span>До</span>
            <input type="date" className="fld" name="to" defaultValue={to} aria-label="До датум" />
          </label>
          <select className="fld" name="status" defaultValue={status ?? ""} aria-label="Статус">
            <option value="">Сите статуси</option>
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <button className="btn btn-gold" type="submit">
            <Icon name="search" size="sm" /> Филтрирај
          </button>
        </form>
      </FilterBar>

      <section className="panel">
        {events.length === 0 ? (
          <p className="s1-empty">Нема настани што одговараат на филтерот.</p>
        ) : (
          <table className="s1-tbl s1-cards">
            <thead>
              <tr>
                <th>Датум</th>
                <th>Време</th>
                <th>Локал</th>
                <th>Пар</th>
                <th>Статус</th>
                <th>Гости (проценка)</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className={e.date < today ? "row-past" : undefined}>
                  <td data-label="Датум">{formatVenueDatePadded(e.date)}</td>
                  <td data-label="Време">{e.startTime ? e.startTime.slice(0, 5) : "-"}</td>
                  <td data-label="Локал">{e.venueName}</td>
                  <td data-label="Пар" className="tc-main">
                    <Link href={`/admin/events/${e.id}`}>{e.coupleNames}</Link>
                  </td>
                  <td data-label="Статус">{STATUSES.find((s) => s.value === e.status)?.label ?? e.status}</td>
                  <td data-label="Гости (проценка)">{e.guestEstimate ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
