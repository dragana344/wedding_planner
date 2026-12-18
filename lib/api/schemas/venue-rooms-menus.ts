// lib/api/schemas/venue-rooms-menus.ts
//
// Venue halls, floor plans, table types and menus (manager routes only, 0190).
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { NAME_MAX, TEXT_MAX, QUANTITY_MAX, MONEY_MAX, ID_LIST_MAX, uuid, CM_MAX, cm } from "@/lib/api/schemas/primitives";

/** POST /api/venue/rooms/[id]/layout-history: one step of the floor plan's undo/redo (0189). */
export const roomLayoutStepBody = z.object({ step: z.enum(["undo", "redo"]) });

// ---------------------------------------------------------------------------
// Halls, floor plans, table types and menus: manager routes only (0190)

const cmPositive = z.number().finite().positive().max(CM_MAX);
const shortText = (max: number) => z.string().max(max);

/** POST /api/venue/rooms and PATCH /api/venue/rooms/[id] (name, place and/or size). */
export const roomCreateBody = z.object({
  name: shortText(NAME_MAX),
  address: shortText(1000).nullish(),
  map_url: shortText(2048).nullish(),
});
export const roomPatchBody = z.object({
  name: shortText(NAME_MAX).optional(),
  address: shortText(1000).nullish(),
  map_url: shortText(2048).nullish(),
  width_cm: cmPositive.optional(),
  height_cm: cmPositive.optional(),
});

/** The floor plan's PIN (POST /api/venue/layout-unlock); the owner sends none. */
export const layoutUnlockBody = z.object({ password: z.string().max(200).optional() });

/** A table type of a hall (POST .../table-types, PATCH .../table-types/[id]). */
export const tableTypeBody = z.object({
  name: shortText(NAME_MAX).min(1),
  shape: z.enum(["round", "rectangular"]),
  seats: z.number().int().positive().max(1000),
  width_cm: cmPositive,
  length_cm: cmPositive,
  quantity: z.number().int().min(0).max(QUANTITY_MAX),
});

const fixedType = z.enum(["wall", "pillar", "door", "bar_fixed", "entrance", "wc", "other"]);
const movableType = z.enum(["table", "stage", "dance_floor", "bar_movable", "music", "photo_stage", "other"]);

/** POST /api/venue/rooms/[id]/elements: one new floor-plan element. */
export const roomElementCreateBody = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("fixed"),
    element_type: fixedType,
    x_cm: cm,
    y_cm: cm,
    width_cm: cmPositive,
    height_cm: cmPositive,
    label: shortText(NAME_MAX).nullish(),
  }),
  z.object({
    kind: z.literal("movable"),
    element_type: movableType,
    table_type_id: uuid.nullish(),
    x_cm: cm,
    y_cm: cm,
    width_cm: cmPositive,
    length_cm: cmPositive,
    label: shortText(NAME_MAX).nullish(),
    table_role: z.enum(["guest", "couple", "head", "crew"]).optional(),
    shape: z.enum(["round", "rectangular"]).nullish(),
  }),
]);

/** PATCH /api/venue/rooms/[id]/elements/[elementId]: moved, resized or rotated. */
export const roomElementPatchBody = z.object({
  kind: z.enum(["fixed", "movable"]),
  x_cm: cm.optional(),
  y_cm: cm.optional(),
  width_cm: cmPositive.optional(),
  length_cm: cmPositive.optional(),
  height_cm: cmPositive.optional(),
  rotation_deg: z.number().finite().min(-3600).max(3600).optional(),
});

/** POST /api/venue/rooms/[id]/presets: save the plan under a name (the hall's current one, or the wizard's `elements`). */
export const roomPresetSaveBody = z.object({
  name: shortText(60),
  elements: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
});

/** POST /api/venue/menus/items and PATCH /api/venue/menus/items/[id]. */
export const menuItemBody = z.object({
  course: z.enum(["starter", "main", "dessert", "other"]),
  name: shortText(NAME_MAX).min(1),
  allergen_tags: z.array(shortText(60)).max(50),
  is_vegetarian: z.boolean(),
  is_vegan: z.boolean(),
  price: z.number().finite().min(0).max(MONEY_MAX).nullable(),
  photo_path: shortText(500).nullish(),
});

/** POST /api/venue/menus/templates and PATCH /api/venue/menus/templates/[id]: a package with its dishes. */
export const menuTemplateBody = z.object({
  name: shortText(NAME_MAX).min(1),
  description: shortText(TEXT_MAX).nullish(),
  item_ids: z.array(uuid).max(ID_LIST_MAX),
});
