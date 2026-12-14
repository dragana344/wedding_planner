import "server-only";
import { randomBytes } from "crypto";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireAdmin, type AdminContext } from "@/lib/admin/guard";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { passwordResetRedirectTo } from "@/lib/admin/reset-redirect";
import { emailDomain } from "@/lib/admin/inspect-format";
import { MIN_PASSWORD_LENGTH } from "@/lib/security/password";

// The platform's admins (/admin/admins). An admin is an Auth user with
// app_metadata.role = "platform_admin" (lib/admin/guard.ts) — no table of
// its own — so adding one sets that role (creating the account first when
// there is none, like scripts/make-admin.mjs) and removing one clears it
// and ends the account's sessions. Venue logins are never made admins: an
// admin must be a separate account. Nobody removes themselves, and the last
// admin always stays. Kept apart from the "use server" module so a DB test
// can call it.

const db = () => createServiceRoleClient();
const revalidatePathSafe = (p: string) => {
  try {
    revalidatePath(p);
  } catch {
    /* outside a request (tests) */
  }
};

export const ADMIN_ROLE = "platform_admin";
export const ALREADY_ADMIN_ERROR = "Оваа е-пошта веќе е администратор.";
export const VENUE_LOGIN_ERROR = "Оваа е-пошта е најава на локал. Администраторот мора да има посебна сметка.";
export const CONFIRM_MISMATCH_ERROR = "Е-поштата за потврда не е иста.";
export const REMOVE_SELF_ERROR = "Не можете да се отстраните себеси.";
export const LAST_ADMIN_ERROR = "Ова е последниот администратор и не може да се отстрани.";
export const NOT_ADMIN_ERROR = "Корисникот не е администратор.";

const email = z.string({ error: "Внесете важечка е-пошта." }).trim().toLowerCase().email("Внесете важечка е-пошта.").max(320, "Е-поштата е предолга.");

export const adminUserSchemas = {
  // The address typed twice: the strong confirmation behind giving someone
  // full access to every venue.
  add: z
    .object({ email, confirmEmail: z.string().trim().toLowerCase() })
    .refine((v) => v.email === v.confirmEmail, { message: CONFIRM_MISMATCH_ERROR, path: ["confirmEmail"] }),
  remove: z.object({ userId: z.string().uuid() }),
};

type AuthUser = { id: string; email?: string; created_at: string; last_sign_in_at?: string | null; app_metadata: Record<string, unknown> };

async function allUsers(): Promise<AuthUser[]> {
  const users: AuthUser[] = [];
  for (let page = 1; page <= 200; page++) {
    const { data, error } = await db().auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    users.push(...(data.users as AuthUser[]));
    if (data.users.length < 1000) break;
  }
  return users;
}

export type AdminUser = { id: string; email: string; createdAt: string; lastSignInAt: string | null };

async function loadAdminUsers(): Promise<AdminUser[]> {
  return (await allUsers())
    .filter((u) => u.app_metadata?.role === ADMIN_ROLE)
    .map((u) => ({ id: u.id, email: u.email ?? u.id, createdAt: u.created_at, lastSignInAt: u.last_sign_in_at ?? null }))
    .sort((a, b) => a.email.localeCompare(b.email));
}

/** The admins page's list (read query, guarded like lib/admin/queries.ts). */
export async function listAdminUsers(): Promise<AdminUser[]> {
  await requireAdmin();
  return loadAdminUsers();
}

/** 16 random characters (letters, digits, - and _), shown to the admin once. */
function oneTimePassword(): string {
  const password = randomBytes(12).toString("base64url");
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error("password too short");
  return password;
}

export type AddedAdmin = {
  userId: string;
  email: string;
  /** Shown once; the new admin signs in with it (or with the emailed link). */
  password: string;
  /** Whether the "set your password" email went out (email may not be set up). */
  emailSent: boolean;
};

export const adminUsersCore = {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async add(i: z.infer<typeof adminUserSchemas.add>, _ctx: AdminContext) {
    const password = oneTimePassword();
    const existing = (await allUsers()).find((u) => u.email?.toLowerCase() === i.email) ?? null;
    let userId: string;
    if (existing) {
      if (existing.app_metadata?.role === ADMIN_ROLE) throw new Error(ALREADY_ADMIN_ERROR);
      // Fail closed: an unreadable staff check never grants the role.
      const { data: staff, error: staffError } = await db().from("venue_staff").select("venue_id").eq("user_id", existing.id).limit(1);
      if (staffError) throw staffError;
      if (staff?.length) throw new Error(VENUE_LOGIN_ERROR);
      // An account without a role (e.g. a former admin): give it the role and a fresh password.
      const { error } = await db().auth.admin.updateUserById(existing.id, {
        password,
        email_confirm: true,
        app_metadata: { ...existing.app_metadata, role: ADMIN_ROLE, must_change_password: true },
      });
      if (error) throw error;
      userId = existing.id;
    } else {
      // must_change_password: the one-time password was seen by the admin who
      // added them, so the new admin picks their own first (lib/admin/guard.ts).
      const { data, error } = await db().auth.admin.createUser({
        email: i.email,
        password,
        email_confirm: true,
        app_metadata: { role: ADMIN_ROLE, must_change_password: true },
      });
      if (error) {
        const code = (error as { code?: string }).code;
        if (code === "email_exists" || code === "user_already_exists") throw new Error("Веќе постои сметка со оваа е-пошта.");
        throw error;
      }
      userId = data.user.id;
    }

    // Same link as "Заборавена лозинка?". Email may not be set up yet; the
    // admin still has the password on screen, so this never fails the action.
    let emailSent = false;
    try {
      const redirectTo = await passwordResetRedirectTo();
      const { error } = await db().auth.resetPasswordForEmail(i.email, redirectTo ? { redirectTo } : undefined);
      emailSent = !error;
    } catch {
      emailSent = false;
    }

    revalidatePathSafe("/admin/admins");
    const added: AddedAdmin = { userId, email: i.email, password, emailSent };
    return {
      data: added,
      audit: { action: "admin_user_added", targetId: userId, details: { email_domain: emailDomain(i.email), email_sent: emailSent, existing_account: !!existing } },
    };
  },

  async remove(i: z.infer<typeof adminUserSchemas.remove>, ctx: AdminContext) {
    if (i.userId === ctx.adminUserId) throw new Error(REMOVE_SELF_ERROR);
    const admins = await loadAdminUsers();
    const target = admins.find((a) => a.id === i.userId);
    if (!target) throw new Error(NOT_ADMIN_ERROR);
    if (admins.length <= 1) throw new Error(LAST_ADMIN_ERROR);

    const { data, error } = await db().auth.admin.getUserById(i.userId);
    if (error) throw error;
    const metadata = (data.user?.app_metadata ?? {}) as Record<string, unknown>;
    const setRole = async (role: string | null) => {
      const { error: updateError } = await db().auth.admin.updateUserById(i.userId, { app_metadata: { ...metadata, role } });
      if (updateError) throw updateError;
    };
    await setRole(null);
    // Two admins removing each other at the same moment could both pass the
    // count above; whoever finds nobody left puts the role back.
    if ((await loadAdminUsers()).length === 0) {
      await setRole(ADMIN_ROLE);
      throw new Error(LAST_ADMIN_ERROR);
    }
    // The guard reads the role from the Auth server on every request, so the
    // panel is closed to them at once; this also ends their sessions.
    const { error: signOutError } = await db().rpc("admin_sign_out_user", { p_user_id: i.userId });
    if (signOutError) throw signOutError;

    revalidatePathSafe("/admin/admins");
    return { data: null, audit: { action: "admin_user_removed", targetId: i.userId, details: { email_domain: emailDomain(target.email) } } };
  },
};
