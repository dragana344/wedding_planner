import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { deleteMenuTemplate, saveMenuTemplate } from "@/lib/venue/menus";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { diffSnapshots } from "@/lib/venue/audit-changes";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, menuTemplateBody, uuid } from "@/lib/api/schemas";

const params = z.object({ templateId: uuid });

// A package's name, description and dishes (0190): manager only, audited
// with what changed.
export const PATCH = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const saved = await saveMenuTemplate(
        who.venueId, params.templateId,
        { name: body.name.trim(), description: body.description?.trim() || null, itemIds: body.item_ids }, createServiceRoleClient(),
      );
      if (!saved || !saved.before) return NextResponse.json({ error: "Пакетот не е пронајден." }, { status: 404 });
      const changes = diffSnapshots(
        { name: saved.before.name, description: saved.before.description, dishes: saved.before.dishes },
        { name: saved.template.name, description: saved.template.description, dishes: saved.dishes },
      );
      if (changes.length > 0) {
        await recordAudit({
          action: "menu_template_updated", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.templateId,
          details: { name: saved.template.name, changes }, managerName: who.managerName,
        });
      }
      return NextResponse.json({ template: saved.template });
    } catch (err) {
      return errorResponse(err, "Не успеа зачувувањето на пакетот. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: menuTemplateBody, params },
);

// Taking a package off the venue's list (0189): manager only. One an event
// uses is archived (0181), one nobody uses is deleted.
export const DELETE = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    const db = createServiceRoleClient();
    try {
      const { data: found } = await db.from("menu_templates").select("name").eq("id", params.templateId).eq("venue_id", who.venueId).maybeSingle();
      const result = await deleteMenuTemplate(who.venueId, params.templateId, db);
      if (!result) return NextResponse.json({ error: "Пакетот не е пронајден." }, { status: 404 });
      await recordAudit({
        action: result === "archived" ? "menu_template_archived" : "menu_template_deleted", actorType: "staff", actorId: who.actorId,
        venueId: who.venueId, targetId: params.templateId, details: { name: found?.name ?? null }, managerName: who.managerName,
      });
      return NextResponse.json({ result });
    } catch (err) {
      return errorResponse(err, "Не успеа бришењето на пакетот. Обидете се повторно.", request);
    }
  },
  { params },
);
