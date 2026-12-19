import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { startOfDaySkopjeIso, endOfDaySkopjeIso } from "@/lib/admin/audit-filters";
import { countByColor, isNotificationColor, type NotificationColor, type NotificationCounts } from "@/lib/notification-colors";
import { listManagers } from "@/lib/venue/managers";
import { listAuditPeople, listVenueNotifications, type VenueNotification } from "@/lib/venue/notifications";
import { parseNotificationsFilters, type DateRange, type NotificationsSearchParams } from "@/lib/venue/notifications-filters";

/** Everything Известувања shows for one set of filters. */
export type NotificationsView = {
  items: VenueNotification[];
  /** The chosen period's own list; null without a period. */
  ranged: VenueNotification[] | null;
  range: DateRange | null;
  color: NotificationColor | null;
  /** The person the list is filtered by. */
  person: string | null;
  people: string[];
  counts: NotificationCounts;
};

/**
 * The page is rendered for the shared staff login, which is not told the
 * managers' names: their rows say "од менаџер" and the people filter holds
 * only the names staff typed themselves (0188). A signed-in manager gets the
 * full view from GET /api/venue/notifications.
 */
export async function loadNotificationsView(
  client: SupabaseClient,
  venueId: string,
  params: NotificationsSearchParams,
  { managerNames }: { managerNames: boolean },
): Promise<NotificationsView> {
  const range = parseNotificationsFilters(params) ?? null;
  const color = isNotificationColor(params.color) ? params.color : null;
  const [managers, audited] = await Promise.all([listManagers(venueId), listAuditPeople(client, venueId)]);
  const isManager = new Set(managers.map((m) => m.name));
  // The venue's managers are listed even before they have done anything.
  const people = Array.from(new Set(managerNames ? [...isManager, ...audited] : audited.filter((name) => !isManager.has(name)))).sort((a, b) =>
    a.localeCompare(b, "mk"),
  );
  const asked = params.manager?.trim() || null;
  const person = asked && (managerNames || people.includes(asked)) ? asked : null;

  const list = (limit: number, when: { from: string; to: string } | undefined, byColor: NotificationColor | undefined) =>
    listVenueNotifications(client, venueId, limit, when, byColor, person ?? undefined, { managerNames });
  const [items, unfiltered, ranged] = await Promise.all([
    list(50, undefined, color ?? undefined),
    // The pills' counts ignore the colour filter, so every pill keeps its number.
    color ? list(50, undefined, undefined) : null,
    range ? list(200, { from: startOfDaySkopjeIso(range.from), to: endOfDaySkopjeIso(range.to) }, color ?? undefined) : null,
  ]);
  return { items, ranged, range, color, person, people, counts: countByColor((unfiltered ?? items).map((n) => n.color)) };
}
