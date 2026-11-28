import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { addMenuItem } from "@/lib/venue/menus";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, menuItemBody } from "@/lib/api/schemas";

// A new dish (0190): manager only, like prices and packages.
export const POST = withPublic(
  async ({ request, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const { photo_path: _photo, ...fields } = body;
      void _photo; // a photo is attached after the dish exists (PATCH)
      const item = await addMenuItem({ ...fields, venue_id: who.venueId, tiers: ["special"] }, createServiceRoleClient());
      await recordAudit({
        action: "menu_item_created", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: item.id,
        details: { name: item.name, price: item.price }, managerName: who.managerName,
      });
      return NextResponse.json({ item });
    } catch (err) {
      return errorResponse(err, "Не успеа додавањето на јадењето. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: menuItemBody },
);
