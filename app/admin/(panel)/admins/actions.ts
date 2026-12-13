"use server";

// Thin Server Action wrappers for /admin/admins: guard → validate → run →
// audit is adminAction's job; the logic is lib/admin/admin-users-core.ts.
// Every export must be `adminAction(...)` — tests/security/admin-static.test.ts
// enforces the shape.

import { adminAction } from "@/lib/admin/actions";
import { adminUsersCore as core, adminUserSchemas as schemas } from "@/lib/admin/admin-users-core";

export const addAdminUser = adminAction(schemas.add, core.add);
export const removeAdminUser = adminAction(schemas.remove, core.remove);
