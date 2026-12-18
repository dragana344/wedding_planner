import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin/guard";
import { AdminTwoFactor } from "@/components/admin/AdminTwoFactor";

export const dynamic = "force-dynamic";

// The second step of the admin sign-in (lib/admin/guard.ts sends every admin
// page here until it is done). Outside the (panel) layout, which would send
// it straight back here.
export default async function AdminTwoFactorPage() {
  const ctx = await requireAdmin({ page: true, allowWithoutTwoFactor: true });
  if (ctx.twoFactorPassed) redirect("/admin");
  return <AdminTwoFactor enrolled={ctx.twoFactorEnrolled === true} />;
}
