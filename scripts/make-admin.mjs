// Marks one Supabase Auth user as the platform admin (spec §3.2).
//   node --env-file=.env.local scripts/make-admin.mjs owner@example.com   (staging)
// For production give the file with its two values instead (docs/production/ADMIN.md).
// Creates the user if missing. Either way the account gets a new one-time
// password, printed once, and an emailed link to set its own, like an admin
// added from the panel (lib/admin/admin-users-core.ts). Refuses venue staff
// and an account that is already an admin.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const email = process.argv[2];
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!email || !url || !key) {
  console.error("Usage: node --env-file=<env> scripts/make-admin.mjs <email>");
  process.exit(1);
}
const admin = createClient(url, key, { auth: { persistSession: false } });

let user = null;
for (let page = 1; !user; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw error;
  user = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase()) ?? null;
  if (data.users.length < 1000) break;
}

const password = randomBytes(12).toString("base64url");
const adminMetadata = { role: "platform_admin", must_change_password: true };

if (user) {
  if (user.app_metadata?.role === "platform_admin") {
    console.error(`${email} is already a platform admin; nothing was changed. For a new password use "Заборавена лозинка?" at admin.<domain>/login.`);
    process.exit(1);
  }
  // Fail closed: if this check errors we do not know whether the user is
  // staff, so we must not proceed to grant platform_admin.
  const { data: staff, error: staffError } = await admin.from("venue_staff").select("venue_id").eq("user_id", user.id);
  if (staffError) throw staffError;
  if (staff?.length) {
    console.error("This user is venue staff; an admin must be a separate account.");
    process.exit(1);
  }
  // Someone else may have opened this account, so the role never goes to the
  // old password: both change in one call, which also ends every session.
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    password,
    email_confirm: true,
    app_metadata: { ...user.app_metadata, ...adminMetadata },
  });
  if (error) throw error;
  console.log(`${email} is now a platform admin. Its old password and sessions no longer work.`);
} else {
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: adminMetadata });
  if (error) throw error;
  console.log(`Created ${email} (${data.user.id}) as platform admin.`);
}

// The link lands on this site's /reset-password when NEXT_PUBLIC_SITE_URL is
// set; otherwise Supabase's own Site URL decides. Email may not be set up yet:
// the one-time password below is enough on its own.
const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
const { error: resetError } = await admin.auth.resetPasswordForEmail(email, site ? { redirectTo: `${site}/reset-password` } : undefined);
console.log(resetError ? `The link to set a password could not be emailed: ${resetError.message}` : "A link to set a password was emailed.");
console.log(`One-time password, shown only now: ${password}`);
console.log("Next: sign in at admin.<domain>/login and set your own password.");
