import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * Removes every authenticator app linked to the signed-in account. Sign-in is
 * email and password only (DECISIONS.md, 2026-12-22), but an account that
 * linked an app earlier still has it, and Auth then refuses a new password
 * from a session without its code. Call it right before the password is saved,
 * once this session is allowed to do that.
 */
export async function removeAuthenticatorApps(supabase: SupabaseClient): Promise<void> {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  for (const { id } of data.user.factors ?? []) {
    const { error: deleteError } = await createServiceRoleClient().auth.admin.mfa.deleteFactor({ userId: data.user.id, id });
    if (deleteError) throw deleteError;
  }
}
