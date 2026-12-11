import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { parseExportFilter, selectGuests } from "@/lib/couple/guest-filters";
import { XLSX_MIME, guestsToXlsx } from "@/lib/couple/guest-xlsx";
import { getEventMenuNames, listGuests, loadGuestSeats } from "@/lib/couple/guests";

// Pack D: the guest list as an Excel file, for one of the fixed filters
// (?filter=all|confirmed|waiting|declined|manual|side:bride|side:groom|side:shared|table:<label>|group:<name>).
// Like the CSV and the on-screen list: both organizers see every guest, so the file is not narrowed by side.
const INVALID_FILTER_ERROR = "Непознат избор за извоз.";

export const GET = withCoupleEvent(
  async ({ request, eventId }) => {
    const filter = parseExportFilter(new URL(request.url).searchParams.get("filter"));
    if (!filter) return NextResponse.json({ error: INVALID_FILTER_ERROR }, { status: 400 });
    const [guests, menus, seats] = await Promise.all([listGuests(eventId), getEventMenuNames(eventId), loadGuestSeats(eventId)]);
    const chosen = selectGuests(guests, seats, filter);
    // A fresh ArrayBuffer-backed copy: a Response body must not be a view on a shared buffer.
    const bytes = guestsToXlsx(chosen, seats, menus);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": XLSX_MIME,
        "content-disposition": 'attachment; filename="gosti.xlsx"',
        "cache-control": "no-store",
      },
    });
  },
  { fallbackError: "Не успеа извозот на гостите." },
);
