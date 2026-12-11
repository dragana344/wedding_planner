import { headers } from "next/headers";
import { listGuests, getEventMenuNames, loadGuestSeats } from "@/lib/couple/guests";
import { getEventSummary } from "@/lib/couple/dashboard";
import { buildPrintGuestGroups } from "@/lib/couple/guest-print";
import { exportFilterLabel, exportFilterOptions, exportFilterValue, groupNames, parseExportFilter, selectGuests } from "@/lib/couple/guest-filters";
import { eventHasFeature } from "@/lib/entitlements/server";
import { formatMkDate } from "@/lib/date";
import { PrintGuestList } from "@/components/couple/guests/print/PrintGuestList";
import { printSerif } from "@/components/seating/print/font";

export const dynamic = "force-dynamic";

/**
 * The couple's own guest list, ready to print or save as PDF via the browser's
 * print dialog. `?filter=` picks who is printed (same set as the Excel export).
 */
export default async function GuestsPrintPage({ searchParams }: { searchParams: Promise<{ filter?: string | string[] }> }) {
  const { filter: filterParam } = await searchParams;
  const requestHeaders = await headers();
  const eventId = requestHeaders.get("x-couple-event-id")!;
  const [guests, menus, summary, seats, personalLinks] = await Promise.all([
    listGuests(eventId),
    getEventMenuNames(eventId),
    getEventSummary(eventId),
    loadGuestSeats(eventId),
    eventHasFeature(eventId, "personal_invite_links"),
  ]);
  const isWedding = summary.event_type === "wedding";
  const filter = parseExportFilter(typeof filterParam === "string" ? filterParam : null) ?? { kind: "all" as const };
  const chosen = selectGuests(guests, seats, filter);
  const allGroups = buildPrintGuestGroups(chosen, menus, isWedding, seats);
  // A narrowed print has no use for the sides that came out empty (but never prints nothing at all).
  const narrowed = filter.kind !== "all";
  const groups = narrowed && chosen.length > 0 ? allGroups.filter((g) => g.rows.length > 0) : allGroups;
  const subtitle = `${formatMkDate(summary.event_date)} · ${summary.venue_name}`;
  return (
    <PrintGuestList
      title={summary.couple_names}
      subtitle={filter.kind === "all" ? subtitle : `${subtitle} · ${exportFilterLabel(filter)}`}
      groups={groups}
      fontClassName={printSerif.variable}
      backHref="/couple/guests"
      filterOptions={exportFilterOptions(seats, { isWedding, groups: groupNames(guests) })}
      filterValue={exportFilterValue(filter)}
      showAttendance={personalLinks}
    />
  );
}
