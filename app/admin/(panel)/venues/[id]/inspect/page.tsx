import { requireAdmin } from "@/lib/admin/guard";
import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";
import { notFound } from "next/navigation";
import {
  getInspectOverview,
  getInspectSettings,
  getInspectVenue,
  listInspectEvents,
  listInspectHalls,
  listInspectManagers,
  listInspectMenus,
  listInspectReservationDays,
  parseInspectSection,
  recordInspection,
} from "@/lib/admin/inspect";
import { InspectTabs } from "@/components/admin/inspect/InspectTabs";
import {
  InspectEvents,
  InspectHalls,
  InspectHeader,
  InspectManagers,
  InspectMenus,
  InspectOverview,
  InspectReservations,
  InspectSettings,
} from "@/components/admin/inspect/InspectSections";
import { todayIn } from "@/lib/date";
import { dateParam, firstParam, type RawParams } from "@/lib/admin/list-filters";

export const dynamic = "force-dynamic";

// "Погледни како локалот": a read-only look at one venue for the admin
// (lib/admin/inspect.ts). Rendered on the server with the service role; it
// neither signs in as the venue nor mints any venue session or token, and
// every view leaves one audit row (admin_inspected_venue, details: section).
export default async function InspectVenuePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<RawParams>;
}) {
  await requireAdmin({ page: true });
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const venue = await getInspectVenue(id);
  if (!venue) notFound();
  const section = parseInspectSection(firstParam(query.tab));
  await recordInspection(venue.id, section);
  const today = todayIn();

  let body: React.ReactNode;
  if (section === "events") {
    const page = Math.max(1, Number.parseInt(firstParam(query.page) ?? "1", 10) || 1);
    const { events, total, pageCount } = await listInspectEvents(venue.id, page);
    body = <InspectEvents venueId={venue.id} events={events} page={Math.min(page, pageCount)} pageCount={pageCount} total={total} today={today} />;
  } else if (section === "reservations") {
    const from = dateParam(query.from) ?? today;
    body = <InspectReservations venueId={venue.id} from={from} days={await listInspectReservationDays(venue.id, from)} />;
  } else if (section === "halls") {
    body = <InspectHalls halls={await listInspectHalls(venue.id)} />;
  } else if (section === "menus") {
    const { menus, dishes } = await listInspectMenus(venue.id);
    body = <InspectMenus menus={menus} dishes={dishes} />;
  } else if (section === "managers") {
    body = <InspectManagers managers={await listInspectManagers(venue.id)} />;
  } else if (section === "settings") {
    const settings = await getInspectSettings(venue.id);
    body = settings ? <InspectSettings settings={settings} /> : null;
  } else {
    body = <InspectOverview overview={await getInspectOverview(venue.id)} />;
  }

  return (
    <div className="wrap">
      <p style={{ margin: 0 }}>
        <Link href={`/admin/venues/${venue.id}`} className="back-link">
          <Icon name="left" size="sm" /> Назад кон локалот
        </Link>
      </p>
      <InspectHeader venue={venue} />
      <InspectTabs venueId={venue.id} active={section} />
      {body}
    </div>
  );
}
