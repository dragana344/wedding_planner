// lib/api/schemas/organizers.ts
//
// A full organizer's contact details and login (0217). Used by the couple's organizer routes and by
// the venue's event creation (lib/api/schemas/venue-events.ts), so it lives in its own leaf module.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { newPassword } from "@/lib/api/schemas/primitives";

/** 0217: a full organizer's contact details. Name is required, e-mail and phone are optional. */
const organizerContact = {
  full_name: z.string().trim().min(1, { error: "Внесете име и презиме." }).max(120, { error: "Името е предолго." }),
  // E-mail is required (client decision 2026-12-10), phone is optional.
  email: z.string().trim().min(1, { error: "Внесете е-пошта." }).max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { error: "Внесете валидна е-пошта." }),
  phone: z.string().trim().max(40, { error: "Телефонот е предолг." }).optional(),
  /** Weddings only: which of the two organizers this is (a label, the rights are equal). */
  party: z.union([z.enum(["bride", "groom"]), z.literal("")]).nullable().optional(),
};
/** A full organizer (0217): own login, the couple's rights. At most two per event. */
export const organizerCreateBody = z.object({
  ...organizerContact,
  username: z
    .string()
    .trim()
    .regex(/^[\p{L}\p{N}._-]{3,60}$/u, { error: "Корисничкото име: 3–60 букви, бројки, точка, цртичка." }),
  password: newPassword,
});
/** The signed-in organizer's own contact details. */
export const organizerProfileBody = z.object(organizerContact);
