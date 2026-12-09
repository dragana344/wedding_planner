"use server";

import { adminAction } from "@/lib/admin/actions";
import { adminFirstPasswordCore, adminFirstPasswordSchema } from "@/lib/admin/first-password-core";

// The only admin action allowed while the admin still has to set their own password.
export const setAdminFirstPassword = adminAction(adminFirstPasswordSchema, adminFirstPasswordCore.set, { allowFirstPassword: true });
