import { redirect } from "next/navigation";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { checkAdminForRequest } from "@/lib/admin/guard";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage() {
  // Someone already signed in goes on; requireAdmin there asks for any step still missing.
  if (await checkAdminForRequest()) redirect("/admin");
  return <AdminLogin />;
}
