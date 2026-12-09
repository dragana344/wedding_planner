"use server";

// Thin Server Action wrappers: guard → validate → run → audit is
// adminAction's job (lib/admin/actions.ts); this module only wires each
// schema/core-function pair from lib/admin/venue-actions-core.ts. Every
// export must be `adminAction(...)` — tests/security/admin-static.test.ts
// enforces the shape.

import { adminAction } from "@/lib/admin/actions";
import { venueActionCore as core, venueSchemas as schemas } from "@/lib/admin/venue-actions-core";

export const createVenue = adminAction(schemas.create, core.create);
export const renameVenue =adminAction(schemas.rename, core.rename);
export const setVenuePlan = adminAction(schemas.setPlan, core.setPlan);
export const saveVenueOverride = adminAction(schemas.saveOverride, core.saveOverride);
export const setVenueRestriction = adminAction(schemas.setRestriction, core.setRestriction);
export const setVenueBilling = adminAction(schemas.setBilling, core.setBilling);
export const addVenuePayment = adminAction(schemas.addPayment, core.addPayment);
export const updateVenuePayment = adminAction(schemas.updatePayment, core.updatePayment);
export const deleteVenuePayment = adminAction(schemas.deletePayment, core.deletePayment);
export const scheduleVenueDeletion = adminAction(schemas.scheduleRemoval, core.scheduleRemoval);
export const cancelVenueDeletion = adminAction(schemas.cancelRemoval, core.cancelRemoval);
export const deleteVenue = adminAction(schemas.remove, core.remove);
export const signOutStaff = adminAction(schemas.staff, core.staffSignOut);
export const resetManagerPassword = adminAction(schemas.manager, core.managerPasswordReset);
