// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import {
  listMenuTemplates,
  saveMenuTemplate,
  addMenuItem,
  updateMenuItem,
  MENU_DISH_NOT_OURS_ERROR,
  deleteMenuTemplate,
  deleteMenuItem,
  listMenuItems,
  listMenuTemplateItems,
  setMenuTemplateItems,
} from "@/lib/venue/menus";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

let venueId: string;
// 0190: menus are written by the manager routes (service role).
const createMenuTemplate = async (venue: string, name: string) =>
  (await saveMenuTemplate(venue, null, { name, description: null, itemIds: [] }, admin))!.template;

describe("menus data layer", () => {
  beforeAll(async () => {
    const { data } = await admin.from("venues").insert({ name: "Menus Test Venue" }).select().single();
    venueId = data!.id;
  });

  afterAll(async () => {
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("adds items to the venue's shared pool", async () => {
    const item = await addMenuItem({
      venue_id: venueId,
      tiers: ["special"],
      course: "main",
      name: "Grilled chicken",
      allergen_tags: ["gluten"],
      is_vegetarian: false,
      is_vegan: false,
      price: 12.5,
    }, admin);
    expect(item.price).toBe(12.5);
    expect(item.photo_path).toBeNull();
    expect(item.tiers).toEqual(["special"]);

    const pool = await listMenuItems(venueId);
    expect(pool.some((i) => i.id === item.id)).toBe(true);

    await deleteMenuItem(venueId, item.id, admin);
  });

  it("lets the same pool item belong to more than one standard package, and deleting a template doesn't delete the item", async () => {
    const chicken = await addMenuItem({
      venue_id: venueId,
      tiers: ["special"],
      course: "main",
      name: "Печено пиле",
      allergen_tags: [],
      is_vegetarian: false,
      is_vegan: false,
      price: 10,
    }, admin);

    const templateA = await createMenuTemplate(venueId, "Package A");
    const templateB = await createMenuTemplate(venueId, "Package B");

    await setMenuTemplateItems(templateA.id, [chicken.id], admin);
    await setMenuTemplateItems(templateB.id, [chicken.id], admin);

    const itemsA = await listMenuTemplateItems(templateA.id);
    const itemsB = await listMenuTemplateItems(templateB.id);
    expect(itemsA.map((i) => i.id)).toEqual([chicken.id]);
    expect(itemsB.map((i) => i.id)).toEqual([chicken.id]);

    await deleteMenuTemplate(venueId, templateA.id, admin);

    const stillInPool = await listMenuItems(venueId);
    expect(stillInPool.some((i) => i.id === chicken.id)).toBe(true);

    const itemsBAfter = await listMenuTemplateItems(templateB.id);
    expect(itemsBAfter.map((i) => i.id)).toEqual([chicken.id]);

    await deleteMenuTemplate(venueId, templateB.id, admin);
    await deleteMenuItem(venueId, chicken.id, admin);
  });

  it("deletes a menu template without deleting its pool items", async () => {
    const template = await createMenuTemplate(venueId, "Seasonal Menu");
    const soup = await addMenuItem({
      venue_id: venueId,
      tiers: ["special"],
      course: "starter",
      name: "Soup",
      allergen_tags: [],
      is_vegetarian: true,
      is_vegan: true,
      price: 5,
    }, admin);
    await setMenuTemplateItems(template.id, [soup.id], admin);

    await deleteMenuTemplate(venueId, template.id, admin);

    const templates = await listMenuTemplates(venueId);
    expect(templates.some((t) => t.id === template.id)).toBe(false);

    const items = await listMenuItems(venueId);
    expect(items.some((i) => i.id === soup.id)).toBe(true);

    await deleteMenuItem(venueId, soup.id, admin);
  });
  it("saves a package with its dishes in one go, only this venue's dishes, and reports what changed (0190)", async () => {
    const soup = await addMenuItem({ venue_id: venueId, tiers: ["special"], course: "starter", name: "Чорба", allergen_tags: [], is_vegetarian: true, is_vegan: false, price: 3 }, admin);
    const fish = await addMenuItem({ venue_id: venueId, tiers: ["special"], course: "main", name: "Пастрмка", allergen_tags: [], is_vegetarian: false, is_vegan: false, price: 9 }, admin);
    const created = await saveMenuTemplate(venueId, null, { name: "Свадбено", description: null, itemIds: [soup.id] }, admin);
    expect(created?.before).toBeNull();
    expect(created?.dishes).toEqual(["Чорба"]);
    const changed = await saveMenuTemplate(venueId, created!.template.id, { name: "Свадбено 2", description: "ново", itemIds: [soup.id, fish.id] }, admin);
    expect(changed?.before).toEqual({ name: "Свадбено", description: null, dishes: ["Чорба"] });
    expect(changed?.dishes).toEqual(["Пастрмка", "Чорба"]);
    // Another venue's package isn't found; a dish of another venue refuses the whole save.
    expect(await saveMenuTemplate("00000000-0000-0000-0000-000000000000", created!.template.id, { name: "x", description: null, itemIds: [] }, admin)).toBeNull();
    const { data: other } = await admin.from("venues").insert({ name: "Other menus venue" }).select("id").single();
    const foreign = await addMenuItem({ venue_id: other!.id, tiers: ["special"], course: "main", name: "Туѓо", allergen_tags: [], is_vegetarian: false, is_vegan: false, price: 1 }, admin);
    await expect(saveMenuTemplate(venueId, null, { name: "Лош", description: null, itemIds: [foreign.id] }, admin)).rejects.toThrow(MENU_DISH_NOT_OURS_ERROR);
    expect((await listMenuTemplates(venueId)).some((t) => t.name === "Лош")).toBe(false);

    const priced = await updateMenuItem(venueId, fish.id, { tiers: ["special"], course: "main", name: "Пастрмка", allergen_tags: [], is_vegetarian: false, is_vegan: false, price: 11 }, admin);
    expect(priced?.before.price).toBe(9);
    expect(priced?.after.price).toBe(11);
    expect(await updateMenuItem(other!.id, fish.id, { tiers: ["special"], course: "main", name: "x", allergen_tags: [], is_vegetarian: false, is_vegan: false, price: 1 }, admin)).toBeNull();
    await admin.from("venues").delete().eq("id", other!.id);
  });
});
