"use client";

import { useEffect, useState } from "react";
import type { NotificationsView } from "@/lib/venue/notifications-view";
import { NotificationsList } from "@/components/venue/dashboard/NotificationsList";
import { RangePanel } from "@/components/shared/RangePanel";
import { useManagerElevation, reportElevationRejected } from "@/components/venue/shell/ManagerElevationContext";

/**
 * Известувања. `view` is what the shared staff login may see; with a manager
 * signed in the same filters are asked again with the managers' names. Until
 * that answer (or if it fails) the view without names stays.
 */
export function NotificationsScreen({ view: staffView, today }: { view: NotificationsView; today: string }) {
  const { token } = useManagerElevation();
  const [full, setFull] = useState<{ token: string; of: NotificationsView; view: NotificationsView } | null>(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    // The page's own filters, as they stand in the address.
    fetch(`/api/venue/notifications${window.location.search}`, { headers: { "x-venue-manager-token": token }, signal: controller.signal })
      .then(async (res) => {
        if (res.ok) setFull({ token, of: staffView, view: (await res.json()) as NotificationsView });
        else if (res.status === 403) reportElevationRejected();
      })
      .catch(() => {});
    return () => controller.abort();
  }, [token, staffView]);

  const view = token && full?.token === token && full.of === staffView ? full.view : staffView;
  const { items, ranged, range, color, person, people, counts } = view;
  // Each legend keeps the other filters' params, so switching one doesn't drop the others.
  const keepForColor: Record<string, string> = {};
  const keepForPerson: Record<string, string> = {};
  if (range) {
    keepForColor.notifFrom = keepForPerson.notifFrom = range.from;
    keepForColor.notifTo = keepForPerson.notifTo = range.to;
  }
  if (person) keepForColor.manager = person;
  if (color) keepForPerson.color = color;

  return (
    <NotificationsList
      items={items}
      today={today}
      legend={{ active: color, params: keepForColor, counts }}
      managerFilter={people.length > 1 ? { active: person, options: people, params: keepForPerson } : undefined}
      tools={
        <RangePanel
          title="Известувања по период"
          fromName="notifFrom"
          toName="notifTo"
          defaultFrom={range?.from}
          defaultTo={range?.to}
          isOpen={Boolean(range)}
          resetHref="/venue/notifications"
          resetLabel="Избери друг период"
          triggerLabel="По период"
        >
          {ranged ? <NotificationsList items={ranged} today={today} /> : <p className="muted">Изберете период и притиснете „Прикажи“.</p>}
        </RangePanel>
      }
    />
  );
}
