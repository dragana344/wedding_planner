"use server";

// The venue login panel's Server Actions (components/admin/
// VenueLoginEmailForm.tsx): guard → validate → run → audit through
// adminAction; the logic is lib/admin/venue-login-core.ts. Every export must
// be `adminAction(...)` — tests/security/admin-static.test.ts enforces it.

import { adminAction } from "@/lib/admin/actions";
import { venueLoginCore as core, venueLoginSchemas as schemas } from "@/lib/admin/venue-login-core";

export const changeVenueLoginEmail = adminAction(schemas.changeEmail, core.changeEmail);
export const sendVenueLoginResetLink = adminAction(schemas.sendReset, core.sendReset);
