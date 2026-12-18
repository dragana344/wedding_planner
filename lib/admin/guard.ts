import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { REQUEST_ID_HEADER } from "@/lib/log";

export type AdminContext = {
  adminUserId: string;
  requestId: string | null;
  /**
   * An admin added from the panel must pick their own password first
   * (app_metadata.must_change_password, the same flag a new venue's login
   * carries). requireAdmin refuses them everything else until then.
   */
  mustChangePassword?: boolean;
  /** This session passed the second step (the code from the authenticator app). */
  twoFactorPassed?: boolean;
  /** The account already has an authenticator app; without one it is set up first. */
  twoFactorEnrolled?: boolean;
};

/** Where an admin who still has to set their own password is sent. */
export const ADMIN_FIRST_PASSWORD_PATH = "/admin/first-password";
/** Where an admin sets up or enters the code from their authenticator app. */
export const ADMIN_TWO_FACTOR_PATH = "/admin/two-factor";

/**
 * Every admin needs the second step. ADMIN_MFA_REQUIRED=0 switches it off: the
 * way back in if TOTP is disabled for the whole Supabase project (docs/production/ADMIN.md).
 */
export function adminTwoFactorRequired(): boolean {
  return process.env.ADMIN_MFA_REQUIRED !== "0";
}

export class AdminAccessError extends Error {
  constructor() {
    super("Admin access required.");
  }
}

/**
 * The platform_admin role, confirmed by the Auth server (not the cookie).
 * Fails closed on any error. Takes a
 * client rather than resolving one itself so it can be exercised directly
 * from a DB test, without a Next.js request (headers()/redirect stay in
 * requireAdmin below).
 */
export async function checkAdmin(supabase: SupabaseClient): Promise<AdminContext | null> {
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return null;
    if (data.user.app_metadata?.role !== "platform_admin") return null;
    // The assurance level is a claim of this session's own token, checked by its signature.
    const { data: claims } = await supabase.auth.getClaims();
    return {
      adminUserId: data.user.id,
      requestId: null,
      mustChangePassword: data.user.app_metadata?.must_change_password === true,
      twoFactorPassed: claims?.claims.aal === "aal2",
      twoFactorEnrolled: (data.user.factors ?? []).some((f) => f.status === "verified"),
    };
  } catch {
    return null;
  }
}

/**
 * checkAdmin bound to the current request's cookies, memoised with React
 * cache() so the layout, the page and every read query in one render share a
 * single Auth round trip. cache() is per request on the server; outside a
 * React render (Server Actions) it simply runs each time.
 */
export const checkAdminForRequest = cache(async (): Promise<AdminContext | null> => checkAdmin(await createServerSupabaseClient()));

/**
 * The gate every admin page, read query and Server Action goes through. From a page
 * (`{ page: true }`) a failed check redirects to the admin login instead of
 * throwing, matching how the venue and couple panels gate their pages. An
 * admin who still has to set their own password is sent to (a page) or
 * refused (anything else) ADMIN_FIRST_PASSWORD_PATH's step, except by the
 * first-password page and action themselves (`allowFirstPassword`). After
 * that comes the second step, the code from the authenticator app: the same
 * rule, except for its own page (`allowWithoutTwoFactor`).
 */
export async function requireAdmin(
  options: { page?: boolean; allowFirstPassword?: boolean; allowWithoutTwoFactor?: boolean } = {},
): Promise<AdminContext> {
  const ctx = await checkAdminForRequest();
  if (!ctx) {
    if (options.page) redirect("/admin/login");
    throw new AdminAccessError();
  }
  if (ctx.mustChangePassword && !options.allowFirstPassword) {
    if (options.page) redirect(ADMIN_FIRST_PASSWORD_PATH);
    throw new AdminAccessError();
  }
  const settingFirstPassword = ctx.mustChangePassword && options.allowFirstPassword;
  if (adminTwoFactorRequired() && !ctx.twoFactorPassed && !options.allowWithoutTwoFactor && !settingFirstPassword) {
    if (options.page) redirect(ADMIN_TWO_FACTOR_PATH);
    throw new AdminAccessError();
  }
  return { ...ctx, requestId: (await headers()).get(REQUEST_ID_HEADER) };
}
