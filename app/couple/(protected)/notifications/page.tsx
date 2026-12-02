import { headers } from "next/headers";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getCoupleNames } from "@/lib/couple/couple-names";
import { listCoupleNotifications } from "@/lib/couple/notifications";
import { countByColor, coupleKindColor, isNotificationColor } from "@/lib/notification-colors";
import { CoupleNotificationsList } from "@/components/couple/CoupleNotificationsList";

export const dynamic = "force-dynamic";

export default async function CoupleNotificationsPage({ searchParams }: { searchParams: Promise<{ color?: string | string[] }> }) {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const { color: rawColor } = await searchParams;
  // An unknown colour shows everything.
  const color = isNotificationColor(rawColor) ? rawColor : null;
  const [all, coupleNames] = await Promise.all([listCoupleNotifications(eventId), getCoupleNames(eventId)]);
  const items = color ? all.filter((n) => coupleKindColor(n.kind) === color) : all;

  const counts = countByColor(all.map((n) => coupleKindColor(n.kind)));

  return (
    <main>
      <div className="cs-page">
        <CoupleHeader coupleNames={coupleNames} title="Известувања" subtitle="Промени од салата и одговори од гости" />
        <CoupleNotificationsList items={items} active={color} counts={counts} />
      </div>
    </main>
  );
}
