// lib/api/schemas/rsvp.ts
//
// Public RSVP and the couple's side of a guest's answer.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { NAME_MAX, PARTY_SIZE_MAX, uuid, loadedUpdatedAt } from "@/lib/api/schemas/primitives";

// ---------------------------------------------------------------------------
// Public: RSVP (Macedonian messages: guests read them, A18)

export const RSVP_REQUIRED_ERROR = "Внесете име и одговор.";
export const RSVP_INVALID_ERROR = "Неважечки податоци во одговорот.";
export const RSVP_NOT_FOUND_ERROR = "Поканата не е пронајдена.";
export const RSVP_FAILED_ERROR = "Одговорот не е испратен. Обидете се повторно.";
export const RSVP_ANSWERS = ["confirmed", "declined", "later"] as const;
const PARTY_SIZE_ERROR = `Бројот на лица мора да е цел број од 1 до ${PARTY_SIZE_MAX}.`;
const CHILDREN_MAX = PARTY_SIZE_MAX;

const householdNames = z.array(z.string().max(NAME_MAX, { error: "Името е предолго." }), { error: RSVP_INVALID_ERROR }).max(PARTY_SIZE_MAX, { error: RSVP_INVALID_ERROR });

export const rsvpBody = z
  .object(
    {
      // Optional only with a personal link's token, which names the guest (A1).
      full_name: z.string({ error: RSVP_REQUIRED_ERROR }).max(NAME_MAX, { error: "Името е предолго." }).optional(),
      guest_token: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/, { error: RSVP_INVALID_ERROR }).optional(),
      status: z.enum(RSVP_ANSWERS, { error: RSVP_INVALID_ERROR }).optional(),
      // The yes/no body a page opened before `status` existed still sends.
      attending: z.boolean({ error: RSVP_REQUIRED_ERROR }).optional(),
      party_size: z
        .number({ error: PARTY_SIZE_ERROR })
        .int({ error: PARTY_SIZE_ERROR })
        .min(1, { error: PARTY_SIZE_ERROR })
        .max(PARTY_SIZE_MAX, { error: PARTY_SIZE_ERROR })
        .optional(),
      children_count: z.number().int().min(0).max(CHILDREN_MAX, { error: RSVP_INVALID_ERROR }).optional(),
      menu_counts: z.record(uuid, z.number().int().min(1).max(PARTY_SIZE_MAX), { error: RSVP_INVALID_ERROR }).optional(),
      // 0181: of the children, how many eat no adult menu.
      no_meal_count: z.number().int().min(0).max(CHILDREN_MAX, { error: RSVP_INVALID_ERROR }).optional(),
      allergies: z.string().max(300, { error: "Алергиите се предолги (најмногу 300 знаци)." }).nullable().optional(),
      comment: z.string().max(500, { error: "Коментарот е предолг (најмногу 500 знаци)." }).nullable().optional(),
      // 0179: the people coming with the guest, a phone that helps the shared
      // link find them, and this browser's token from an earlier answer.
      household_names: householdNames.optional(),
      phone: z.string().max(50, { error: RSVP_INVALID_ERROR }).nullable().optional(),
      remember: z.string().max(200, { error: RSVP_INVALID_ERROR }).nullable().optional(),
    },
    { error: RSVP_REQUIRED_ERROR },
  )
  .refine((body) => body.full_name !== undefined || body.guest_token !== undefined, { error: RSVP_REQUIRED_ERROR })
  .refine((body) => body.status !== undefined || body.attending !== undefined, { error: RSVP_REQUIRED_ERROR });

/** Decision 7: the couple types in an answer a guest gave them (same fields as the guest's form). */
export const coupleAnswerBody = z.object(
  {
    status: z.enum(RSVP_ANSWERS, { error: RSVP_INVALID_ERROR }),
    party_size: z.number({ error: PARTY_SIZE_ERROR }).int({ error: PARTY_SIZE_ERROR }).min(1, { error: PARTY_SIZE_ERROR }).max(PARTY_SIZE_MAX, { error: PARTY_SIZE_ERROR }).optional(),
    children_count: z.number().int().min(0).max(CHILDREN_MAX, { error: RSVP_INVALID_ERROR }).optional(),
    menu_counts: z.record(uuid, z.number().int().min(1).max(PARTY_SIZE_MAX), { error: RSVP_INVALID_ERROR }).optional(),
    no_meal_count: z.number().int().min(0).max(CHILDREN_MAX, { error: RSVP_INVALID_ERROR }).optional(),
    allergies: z.string().max(300, { error: "Алергиите се предолги (најмногу 300 знаци)." }).nullable().optional(),
    comment: z.string().max(500, { error: "Коментарот е предолг (најмногу 500 знаци)." }).nullable().optional(),
    household_names: householdNames.optional(),
    // Group D decision 3: the guest's `updated_at` when "Внеси одговор" opened.
    updated_at: loadedUpdatedAt,
  },
  { error: RSVP_INVALID_ERROR },
);

/** "Да се провери": whose a pending answer is — a listed guest, a new guest, or nobody's. */
export const answerResolveBody = z.union([
  // 0184: `mode` answers "Овој гостин има понов одговор": apply anyway, or only link it.
  z.object({ action: z.literal("guest"), guest_id: uuid, mode: z.enum(["apply", "link"]).optional() }),
  z.object({ action: z.literal("new") }),
  z.object({ action: z.literal("ignore") }),
]);

/** A16: "Каде седам?" by name on the shared invitation. */
export const seatLookupBody = z.object(
  { name: z.string({ error: "Внесете име и презиме." }).trim().min(1, { error: "Внесете име и презиме." }).max(NAME_MAX, { error: "Името е предолго." }) },
  { error: "Внесете име и презиме." },
);
