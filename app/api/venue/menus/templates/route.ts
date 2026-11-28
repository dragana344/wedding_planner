import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { saveMenuTemplate } from "@/lib/venue/menus";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, menuTemplateBody } from "@/lib/api/schemas";

// A new package with its dishes (0190): manager only.
export const POST = withPublic(
  async ({ request, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const saved = await saveMenuTemplate(
        who.venueId, null, { name: body.name.trim(), description: body.description?.trim() || null, itemIds: body.item_ids }, createServiceRoleClient(),
      );
      if (!saved) return NextResponse.json({ error: "Пакетот не е пронајден." }, { status: 404 });
      await recordAudit({
        action: "menu_template_created", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: saved.template.id,
        details: { name: saved.template.name, dishes: saved.dishes.length }, managerName: who.managerName,
      });
      return NextResponse.json({ template: saved.template });
    } catch (err) {
      return errorResponse(err, "Не успеа зачувувањето на пакетот. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: menuTemplateBody },
);
