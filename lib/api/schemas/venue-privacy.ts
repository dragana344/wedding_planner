// lib/api/schemas/venue-privacy.ts
//
// Venue privacy routes (DATA-006).
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { uuid } from "@/lib/api/schemas/primitives";

// ---------------------------------------------------------------------------
// Venue privacy (DATA-006). `confirm` is what the staff member typed; the
// route compares it with the couple's names / the venue name.

const confirmText = z.string().max(400);
export const privacyEraseEventBody = z.object({ event_id: uuid, confirm: confirmText });
export const privacyDeleteAccountBody = z.object({ confirm: confirmText });
