import { requireAdmin } from "@/lib/admin/guard";
import { notFound } from "next/navigation";
import { getEventDetail, getEventOverrides } from "@/lib/admin/queries";
import { listOrganizerLogins } from "@/lib/couple/organizers";
import { getEventFeatures } from "@/lib/entitlements/server";
import { EventAdminPanels } from "@/components/admin/EventAdminPanels";
import { BackButton } from "@/components/admin/BackButton";

export const dynamic = "force-dynamic";

export default async function EventDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin({ page: true });
  const { id } = await params;
  const event = await getEventDetail(id);
  if (!event) notFound();
  const [overrides, features, organizers] = await Promise.all([
    getEventOverrides(id),
    getEventFeatures(id),
    event.personalDataErasedAt ? [] : listOrganizerLogins(id),
  ]);
  return (
    <div className="wrap">
      <BackButton label="Настани" />
      <EventAdminPanels event={event} overrides={overrides} features={features} organizers={organizers} />
    </div>
  );
}
