import { NextResponse } from "next/server";
import { z } from "zod";
import { withPublic } from "@/lib/api/handler";
import { uuid } from "@/lib/api/schemas";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { requireStaffForEvent } from "@/lib/venue/event-guard";
import { kitchenSheetData } from "@/lib/venue/kitchen-sheet";
import { renderKitchenTablesPdf } from "@/lib/venue/kitchen-tables-pdf";

// The restaurant's table-by-table sheet as a PDF ("Преземи PDF по маса"): any
// staff member of the event's venue, read with their own client. Seats, menus
// and nameless allergy lines only. Built in memory: it is text.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = withPublic(
  async ({ request, params }) => {
    const guard = await requireStaffForEvent(request, params.eventId);
    if (guard instanceof NextResponse) return guard;
    const data = await kitchenSheetData(await createServerSupabaseClient(), params.eventId);
    const pdf = await renderKitchenTablesPdf(data);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        // ASCII only: the title is a couple's name, which must not reach a header.
        "content-disposition": 'attachment; filename="kujna-po-masa.pdf"',
        "cache-control": "private, no-store",
      },
    });
  },
  { params: z.object({ eventId: uuid }), fallbackError: "Не успеа подготвувањето на PDF-от." },
);
