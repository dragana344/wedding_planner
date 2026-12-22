import "server-only";
import { z } from "zod";
import type { AdminContext } from "@/lib/admin/guard";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { newPassword } from "@/lib/api/schemas";
import { authErrorMessage } from "@/lib/auth-messages";
import { removeAuthenticatorApps } from "@/lib/auth/authenticator-apps";
import { clearMustChangePassword } from "@/lib/venue/onboarding";

// An admin added from the panel (lib/admin/admin-users-core.ts) signs in with
// a one-time password the adding admin saw, so they pick their own first —
// the same app_metadata.must_change_password step a new venue's login has
// (lib/venue/onboarding.ts). requireAdmin sends them to /admin/first-password
// until this has run. Kept apart from the "use server" module so a DB test
// can call it.

export const ALREADY_SET_ERROR = "Лозинката е веќе поставена.";

export const adminFirstPasswordSchema = z.object({ password: newPassword });

export const adminFirstPasswordCore = {
  async set(i: z.infer<typeof adminFirstPasswordSchema>, ctx: AdminContext) {
    if (!ctx.mustChangePassword) throw new Error(ALREADY_SET_ERROR);
    const supabase = await createServerSupabaseClient();
    await removeAuthenticatorApps(supabase);
    const { error } = await supabase.auth.updateUser({ password: i.password });
    if (error) throw new Error(authErrorMessage(error));
    await clearMustChangePassword(ctx.adminUserId);
    // SEC-017: a password change ends the sessions on other devices.
    await supabase.auth.signOut({ scope: "others" });
    return { data: null, audit: { action: "admin_first_password_set", targetId: ctx.adminUserId } };
  },
};
