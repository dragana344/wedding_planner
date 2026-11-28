import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { restoreMenuTemplate } from "@/lib/venue/menus";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { uuid } from "@/lib/api/schemas";

// "Врати" on an archived package (0181): offered for new events again. Manager only since 0190.
export const POST = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const name = await restoreMenuTemplate(who.venueId, params.templateId, createServiceRoleClient());
      if (name === null) return NextResponse.json({ error: "Пакетот не е пронајден." }, { status: 404 });
      await recordAudit({
        action: "menu_template_restored", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.templateId,
        details: { name }, managerName: who.managerName,
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      return errorResponse(err, "Не успеа враќањето на пакетот.", request);
    }
  },
  { params: z.object({ templateId: uuid }) },
);
