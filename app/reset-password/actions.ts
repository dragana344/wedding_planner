"use server";

import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { newPassword } from "@/lib/api/schemas";
import { authErrorMessage, GENERIC_ERROR } from "@/lib/auth-messages";
import { PASSWORD_LENGTH_ERROR } from "@/lib/security/password";
import { removeAuthenticatorApps } from "@/lib/auth/authenticator-apps";
import { isRecoverySession } from "@/lib/auth/recovery";
import { getCurrentVenueId } from "@/lib/venue/current-venue";
import { sendLoginAlertsAfterResponse } from "@/lib/venue/login-alerts";
import { errorFields, log } from "@/lib/log";

const schema = z.object({ password: newPassword });

export type ResetPasswordResult = { ok: true; admin: boolean } | { ok: false; error: string };

/**
 * Sets the new password after "Заборавена лозинка". Only for a session that
 * came from the emailed link: the venue's login is shared, and a signed-in
 * employee must not be able to change it from here.
 */
export async function resetPassword(input: unknown): Promise<ResetPasswordResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: PASSWORD_LENGTH_ERROR };
  try {
    const supabase = await createServerSupabaseClient();
    const { data: claims } = await supabase.auth.getClaims();
    if (!isRecoverySession(claims?.claims)) return { ok: false, error: authErrorMessage({ code: "session_expired" }) };

    await removeAuthenticatorApps(supabase);
    const { data, error } = await supabase.auth.updateUser({ password: parsed.data.password });
    if (error) return { ok: false, error: authErrorMessage(error) };
    // SEC-017: a password change ends the sessions on other devices.
    await supabase.auth.signOut({ scope: "others" });

    const admin = data.user?.app_metadata?.role === "platform_admin";
    if (!admin) {
      const venueId = await getCurrentVenueId(supabase);
      if (venueId) sendLoginAlertsAfterResponse(venueId);
    }
    return { ok: true, admin };
  } catch (err) {
    log("error", "password_reset_failed", errorFields(err));
    return { ok: false, error: GENERIC_ERROR };
  }
}
