import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin/guard";
import { FirstLoginPassword } from "@/components/venue/onboarding/FirstLoginPassword";
import { setAdminFirstPassword } from "./actions";

export const dynamic = "force-dynamic";

// An admin added from the panel picks their own password before anything
// else (lib/admin/guard.ts sends every admin page here until then). Outside
// the (panel) layout, which would send it straight back here.
export default async function AdminFirstPasswordPage() {
  const ctx = await requireAdmin({ page: true, allowFirstPassword: true });
  if (!ctx.mustChangePassword) redirect("/admin");
  return <FirstLoginPassword admin={{ save: setAdminFirstPassword, next: "/admin", loginPath: "/admin/login" }} />;
}
