import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { guestsToCsv } from "@/lib/couple/guest-csv";
import { INVALID_EXPORT_FILTER_ERROR, parseExportFilter, selectGuests } from "@/lib/couple/guest-filters";
import { getEventMenuNames, listGuests, loadGuestSeats } from "@/lib/couple/guests";

// A20: the couple's guest list as a spreadsheet download, for the same fixed
// filters as the Excel file and the print (?filter=...; none = everyone).
export const GET = withCoupleEvent(
  async ({ request, eventId }) => {
    const filter = parseExportFilter(new URL(request.url).searchParams.get("filter"));
    if (!filter) return NextResponse.json({ error: INVALID_EXPORT_FILTER_ERROR }, { status: 400 });
    const [guests, menus, seats] = await Promise.all([listGuests(eventId), getEventMenuNames(eventId), loadGuestSeats(eventId)]);
    return new Response(guestsToCsv(selectGuests(guests, seats, filter), menus), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="gosti.csv"',
        "cache-control": "no-store",
      },
    });
  },
  { fallbackError: "Не успеа извозот на гостите." },
);
