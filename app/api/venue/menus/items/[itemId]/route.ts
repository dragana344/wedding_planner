import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { deleteMenuItem, updateMenuItem, type MenuItem } from "@/lib/venue/menus";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { diffSnapshots } from "@/lib/venue/audit-changes";
import { recordAudit } from "@/lib/audit";
import { errorResponse, withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR, menuItemBody, uuid } from "@/lib/api/schemas";

const params = z.object({ itemId: uuid });

// Changing a dish — name, price, photo and so on (0190): manager only,
// audited with what changed (the price before → after).
export const PATCH = withPublic(
  async ({ request, params, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    // Only a photo this venue uploaded (menu-item-photos/<venue>/...).
    if (body.photo_path && !body.photo_path.startsWith(`${who.venueId}/`)) {
      return NextResponse.json({ error: "Неважечка фотографија." }, { status: 400 });
    }
    try {
      const result = await updateMenuItem(who.venueId, params.itemId, { ...body, tiers: ["special"] }, createServiceRoleClient());
      if (!result) return NextResponse.json({ error: "Јадењето не е пронајдено." }, { status: 404 });
      const pick = (i: MenuItem) => ({
        name: i.name, course: i.course, price: i.price, allergen_tags: i.allergen_tags,
        is_vegetarian: i.is_vegetarian, is_vegan: i.is_vegan,
        photo: i.photo_path ? "има" : "нема",
      });
      const changes = diffSnapshots(pick(result.before), pick(result.after));
      if (result.before.photo_path !== result.after.photo_path && result.before.photo_path && result.after.photo_path) {
        changes.push({ field: "photo", changed: true });
      }
      if (changes.length > 0) {
        await recordAudit({
          action: "menu_item_updated", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.itemId,
          details: { name: result.after.name, changes }, managerName: who.managerName,
        });
      }
      return NextResponse.json({ item: result.after });
    } catch (err) {
      return errorResponse(err, "Не успеа зачувувањето на јадењето. Обидете се повторно.", request);
    }
  },
  { invalidJsonError: INVALID_JSON_ERROR, body: menuItemBody, params },
);

// Removing a dish (0189): manager only. It leaves the packages that had it.
export const DELETE = withPublic(
  async ({ request, params }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    try {
      const name = await deleteMenuItem(who.venueId, params.itemId, createServiceRoleClient());
      if (name === null) return NextResponse.json({ error: "Јадењето не е пронајдено." }, { status: 404 });
      await recordAudit({
        action: "menu_item_deleted", actorType: "staff", actorId: who.actorId, venueId: who.venueId, targetId: params.itemId,
        details: { name }, managerName: who.managerName,
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      return errorResponse(err, "Не успеа бришењето на јадењето. Обидете се повторно.", request);
    }
  },
  { params },
);
