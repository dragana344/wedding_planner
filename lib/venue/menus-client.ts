// Browser-side calls to the manager routes for the menu screen (0189,
// 0190): staff only read dishes, prices and packages; every change goes
// through the server with the manager's token and is audited there. No
// "server-only": imported from "use client" components.
import { post } from "@/lib/venue/events-client";
import type { MenuItem, MenuTemplate } from "@/lib/venue/menus";

export type MenuItemFields = Pick<MenuItem, "course" | "name" | "allergen_tags" | "is_vegetarian" | "is_vegan" | "price"> & {
  photo_path?: string | null;
};

export async function addMenuItemViaApi(fields: MenuItemFields, managerToken: string | null): Promise<MenuItem> {
  const { item } = await post<{ item: MenuItem }>("/api/venue/menus/items", "POST", fields, managerToken);
  return item;
}

export async function updateMenuItemViaApi(itemId: string, fields: MenuItemFields, managerToken: string | null): Promise<MenuItem> {
  const { item } = await post<{ item: MenuItem }>(`/api/venue/menus/items/${itemId}`, "PATCH", fields, managerToken);
  return item;
}

export async function deleteMenuItemViaApi(itemId: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/menus/items/${itemId}`, "DELETE", undefined, managerToken);
}

/** A package with its dishes: created when `templateId` is null, else changed. */
export async function saveMenuTemplateViaApi(
  templateId: string | null,
  input: { name: string; description: string | null; itemIds: string[] },
  managerToken: string | null,
): Promise<MenuTemplate> {
  const body = { name: input.name, description: input.description, item_ids: input.itemIds };
  const { template } = await post<{ template: MenuTemplate }>(
    templateId ? `/api/venue/menus/templates/${templateId}` : "/api/venue/menus/templates",
    templateId ? "PATCH" : "POST",
    body,
    managerToken,
  );
  return template;
}

/** "archived" when an event uses the package (it stays there, 0181), else "deleted". */
export async function deleteMenuTemplateViaApi(templateId: string, managerToken: string | null): Promise<"archived" | "deleted"> {
  const { result } = await post<{ result: "archived" | "deleted" }>(`/api/venue/menus/templates/${templateId}`, "DELETE", undefined, managerToken);
  return result;
}

export async function restoreMenuTemplateViaApi(templateId: string, managerToken: string | null): Promise<void> {
  await post(`/api/venue/menus/templates/${templateId}/restore`, "POST", undefined, managerToken);
}
