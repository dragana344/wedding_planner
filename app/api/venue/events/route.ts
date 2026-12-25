import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { createEventWithCustomMenu } from "@/lib/venue/event-custom-menu";
import { finishEventOrganizers } from "@/lib/venue/event-organizers-server";
import { requireManagerElevation } from "@/lib/venue/manager-guard";
import { LOCKED_MESSAGE } from "@/lib/entitlements/features";
import { getVenueFeatures } from "@/lib/entitlements/server";
import { NOT_AUTHENTICATED_ERROR, errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, createEventBody } from "@/lib/api/schemas";

const MANAGER_REQUIRED_ERROR = "Потребна е најава како менаџер.";
const NO_DISHES_ERROR = "Изберете барем едно јадење.";

export const POST = withPublic(
  async ({ request, body }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    const manager = await requireManagerElevation(request, venueId);
    if (!manager) return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
    const { custom_menu: customMenu, ...input } = body;
    // A new event has no event-level overrides yet: the venue's plan decides.
    const features = customMenu || input.room_layouts ? await getVenueFeatures(venueId) : null;
    // Without seating the database refuses a layout of the event's own, and the
    // whole event with it (0049): the event then keeps the hall's plan.
    if (features && !features.seating.enabled) delete input.room_layouts;
    if (customMenu) {
      if (!features!.custom_menu.enabled) {
        return NextResponse.json({ error: LOCKED_MESSAGE }, { status: 403 });
      }
      if (customMenu.item_ids.length === 0) return NextResponse.json({ error: NO_DISHES_ERROR }, { status: 400 });
    }
    try {
      // The elevation check above is the real authorization now; RLS limits
      // the signed-in staff session's own writes to a few unguarded columns
      // (migration 0096), so the actual write uses the service-role client.
      const serviceClient = createServiceRoleClient();
      const event = await createEventWithCustomMenu(
        serviceClient,
        { ...input, venue_id: venueId, managerName: manager.managerName },
        customMenu ? { name: customMenu.name, itemIds: customMenu.item_ids } : null,
      );
      // 0217: the organizers are the event's real logins (the shared one was a throwaway).
      if (input.organizers) await finishEventOrganizers(event.id, venueId, input.organizers, manager.managerName, serviceClient);
      return NextResponse.json(event);
    } catch (err) {
      return errorResponse(err, "Настанот не можеше да се зачува.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: createEventBody, invalidBodyError: "Неважечки податоци за настанот." },
);

// Whether the venue's plan includes the custom menu, so the new-event form
// can show the locked hint instead of a menu its create would refuse.
export const GET = withPublic(
  async ({ request }) => {
    const supabase = await createServerSupabaseClient();
    const venueId = await getCurrentVenueId(supabase);
    if (!venueId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
    if (!(await requireManagerElevation(request, venueId))) {
      return NextResponse.json({ error: MANAGER_REQUIRED_ERROR }, { status: 403 });
    }
    return NextResponse.json({ customMenuEnabled: (await getVenueFeatures(venueId)).custom_menu.enabled });
  },
  { fallbackError: "Податоците не можеа да се вчитаат." },
);
