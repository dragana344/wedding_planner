import { requireAdmin } from "@/lib/admin/guard";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getVenueDetail, getVenueOverrides, listPlans } from "@/lib/admin/queries";
import { getVenueFeatures } from "@/lib/entitlements/server";
import { VenueAdminPanels } from "@/components/admin/VenueAdminPanels";
import { BackButton } from "@/components/admin/BackButton";
import { InspectLink } from "@/components/admin/inspect/InspectLink";
import { VenueLoginEmailPanel } from "@/components/admin/VenueLoginEmailPanel";
import { VenueTicketsPanel } from "@/components/admin/VenueTicketsPanel";
import { VenueStoragePanel } from "@/components/admin/VenueStoragePanel";
import { formatVenueDatePadded, todayIn } from "@/lib/date";

const STATUS_LABEL: Record<string, string> = {
  preparation: "Подготовка",
  confirmed: "Потврден",
  in_progress: "Во тек",
  completed: "Завршен",
  cancelled: "Откажан",
};

export const dynamic = "force-dynamic";

export default async function VenueDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin({ page: true });
  const { id } = await params;
  const venue = await getVenueDetail(id);
  if (!venue) notFound();
  const [plans, overrides, features] = await Promise.all([listPlans(), getVenueOverrides(id), getVenueFeatures(id)]);
  const today = todayIn();
  const upcoming = venue.events.filter((e) => e.date >= today);
  const past = venue.events.filter((e) => e.date < today);

  return (
    <div className="wrap">
      <div className="adm-top">
        <BackButton label="Локали" />
        <InspectLink venueId={venue.id} />
      </div>

      <VenueAdminPanels venue={venue} plans={plans.map((p) => ({ id: p.id, name: p.name, description: p.description, features: p.features }))} overrides={overrides} features={features} today={today} />
      <VenueLoginEmailPanel venueId={venue.id} />
      <VenueTicketsPanel venueId={venue.id} />
      <VenueStoragePanel venueId={venue.id} />

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Настани</h2>
        </div>
        {venue.events.length === 0 ? <p className="s1-empty">Нема настани за овој локал.</p> : null}
        {venue.events.length > 0 && upcoming.length === 0 ? <p className="s1-empty">Нема претстојни настани.</p> : null}
        {upcoming.length > 0 ? <EventsTable events={upcoming} /> : null}
        {past.length > 0 ? (
          <details className="adm-fold">
            <summary className="adm-fold-s">Поминати настани: {past.length}</summary>
            <EventsTable events={past} />
          </details>
        ) : null}
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Простории</h2>
        </div>
        {venue.rooms.length === 0 ? (
          <p className="s1-empty">Нема дефинирани простории.</p>
        ) : (
          <ul style={{ padding: "12px 20px 12px 36px", listStyle: "disc" }}>
            {venue.rooms.map((r) => (
              <li key={r.id}>{r.name}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function EventsTable({ events }: { events: { id: string; date: string; coupleNames: string; status: string }[] }) {
  return (
    <table className="s1-tbl s1-cards">
      <thead>
        <tr>
          <th>Датум</th>
          <th>Пар</th>
          <th>Статус</th>
        </tr>
      </thead>
      <tbody>
        {events.map((e) => (
          <tr key={e.id}>
            <td data-label="Датум">{formatVenueDatePadded(e.date)}</td>
            <td data-label="Пар" className="tc-main">
              <Link href={`/admin/events/${e.id}`}>{e.coupleNames}</Link>
            </td>
            <td data-label="Статус">{STATUS_LABEL[e.status] ?? e.status}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
