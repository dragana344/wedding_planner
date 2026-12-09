import "server-only";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireAdmin, type AdminContext } from "@/lib/admin/guard";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { passwordResetRedirectTo } from "@/lib/admin/reset-redirect";
import { emailDomain } from "@/lib/admin/inspect-format";

// The venue's sign-in account, from the admin's side (the venue page's
// "Најава на локалот" panel): change the address it signs in with, and send
// a link to set a new password. A venue has one shared login (venue_staff);
// with several we cannot tell which one the venue really uses, so both
// actions refuse rather than guess. Kept apart from the "use server" module
// (app/admin/(panel)/venues/[id]/login-actions.ts) so a DB test can call it.

const db = () => createServiceRoleClient();
const revalidatePathSafe = (p: string) => {
  try {
    revalidatePath(p);
  } catch {
    /* outside a request (tests) */
  }
};

export const LOGIN_EMAIL_TAKEN_ERROR = "Веќе постои сметка со оваа е-пошта.";
export const NO_LOGIN_ERROR = "Овој локал нема најава.";
export const SEVERAL_LOGINS_ERROR =
  "Овој локал има повеќе најави, па не е јасно која ја користи. Промената е можна само кога локалот има една најава.";
export const SAME_EMAIL_ERROR = "Локалот веќе се најавува со оваа е-пошта.";

const email = z.string({ error: "Внесете важечка е-пошта." }).trim().toLowerCase().email("Внесете важечка е-пошта.").max(320, "Е-поштата е предолга.");
const uuid = z.string().uuid();

export const venueLoginSchemas = {
  changeEmail: z.object({ venueId: uuid, newEmail: email }),
  sendReset: z.object({ venueId: uuid }),
};

export type VenueLogin = { kind: "none" } | { kind: "several"; count: number } | { kind: "one"; userId: string; email: string };

async function loadVenueLogin(venueId: string): Promise<VenueLogin> {
  const { data, error } = await db().from("venue_staff").select("user_id").eq("venue_id", venueId);
  if (error) throw error;
  const rows = (data ?? []) as { user_id: string }[];
  if (rows.length === 0) return { kind: "none" };
  if (rows.length > 1) return { kind: "several", count: rows.length };
  const { data: user, error: userError } = await db().auth.admin.getUserById(rows[0].user_id);
  if (userError) throw userError;
  return { kind: "one", userId: rows[0].user_id, email: user.user?.email ?? "" };
}

/** For the panel: which login the venue has (read query, guarded like lib/admin/queries.ts). */
export async function getVenueLogin(venueId: string): Promise<VenueLogin> {
  await requireAdmin();
  return loadVenueLogin(venueId);
}

/** The one login the actions may touch; a plain (user-facing) Error otherwise. */
async function theLogin(venueId: string): Promise<{ userId: string; email: string }> {
  const login = await loadVenueLogin(venueId);
  if (login.kind === "none") throw new Error(NO_LOGIN_ERROR);
  if (login.kind === "several") throw new Error(SEVERAL_LOGINS_ERROR);
  return login;
}

/**
 * Whether another Auth account already signs in with `address`. Checked up
 * front: GoTrue answers an update to a taken address with a bare 500
 * ("Error updating user"), not a code we could tell apart from an outage.
 */
async function emailInUse(address: string, exceptUserId: string): Promise<boolean> {
  for (let page = 1; page <= 200; page++) {
    const { data, error } = await db().auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    if (data.users.some((u) => u.id !== exceptUserId && u.email?.toLowerCase() === address)) return true;
    if (data.users.length < 1000) return false;
  }
  return false;
}

/** The set-password email; email may not be set up, so a failure is reported, never thrown. */
async function trySendReset(address: string): Promise<boolean> {
  try {
    const redirectTo = await passwordResetRedirectTo();
    const { error } = await db().auth.resetPasswordForEmail(address, redirectTo ? { redirectTo } : undefined);
    return !error;
  } catch {
    return false;
  }
}

export const venueLoginCore = {
  // Done with the service role's admin API and confirmed at once
  // (email_confirm): the owner was asked by phone, so no confirmation link
  // goes to either address. The venue has no separate contact address to
  // keep in step — the login is its only email. Audit keeps the domains only.
  // Every session of that login is then ended (admin_sign_out_user, as the
  // venue page's "Одјави од сите уреди"): whoever was signed in signs in again
  // with the new address.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async changeEmail(i: z.infer<typeof venueLoginSchemas.changeEmail>, _ctx: AdminContext) {
    const login = await theLogin(i.venueId);
    if (login.email.toLowerCase() === i.newEmail) throw new Error(SAME_EMAIL_ERROR);
    if (await emailInUse(i.newEmail, login.userId)) throw new Error(LOGIN_EMAIL_TAKEN_ERROR);
    const { error } = await db().auth.admin.updateUserById(login.userId, { email: i.newEmail, email_confirm: true });
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "email_exists" || code === "user_already_exists") throw new Error(LOGIN_EMAIL_TAKEN_ERROR);
      throw error;
    }
    const { error: signOutError } = await db().rpc("admin_sign_out_user", { p_user_id: login.userId });
    if (signOutError) throw signOutError;
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    return {
      data: { email: i.newEmail },
      audit: {
        action: "admin_venue_login_email_changed",
        venueId: i.venueId,
        targetId: login.userId,
        details: { old_domain: emailDomain(login.email), new_domain: emailDomain(i.newEmail) },
      },
    };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async sendReset(i: z.infer<typeof venueLoginSchemas.sendReset>, _ctx: AdminContext) {
    const login = await theLogin(i.venueId);
    const emailSent = await trySendReset(login.email);
    return {
      data: { emailSent },
      audit: { action: "admin_venue_login_reset_link", venueId: i.venueId, targetId: login.userId, details: { email_sent: emailSent } },
    };
  },
};
